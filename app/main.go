// WAIRUA 360 Studio — lanzador de escritorio.
// Sirve la interfaz en 127.0.0.1, abre una ventana de aplicación (Edge/Chrome en modo --app),
// ofrece diálogos nativos, ensamblado de archivos grandes en streaming y trabajos de FFmpeg.
package main

import (
	"bufio"
	"crypto/rand"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const version = "1.3"

//go:embed web/index.html
var webFS embed.FS

var (
	token    string
	allowed  = map[string]bool{} // rutas autorizadas (elegidas por el usuario o generadas)
	allowDir = map[string]bool{}
	allowMu  sync.Mutex
	lastPing atomic.Int64
	jobs     = map[string]*Job{}
	jobsMu   sync.Mutex
	encMu    sync.Mutex
	encoders []string
	encReady bool
	probedFor string
	probing   atomic.Bool
	lastDir  string
)

type Job struct {
	ID      string  `json:"id"`
	State   string  `json:"state"` // running, done, error, cancelled
	Error   string  `json:"error,omitempty"`
	Done    int64   `json:"done"`
	Total   int64   `json:"total"`
	OutTime float64 `json:"outTime,omitempty"`
	Speed   string  `json:"speed,omitempty"`
	FPS     string  `json:"fps,omitempty"`
	cmd     *exec.Cmd
	mu      sync.Mutex
	cancel  atomic.Bool
}

func (j *Job) snapshot() Job {
	j.mu.Lock()
	defer j.mu.Unlock()
	return Job{ID: j.ID, State: j.State, Error: j.Error, Done: j.Done, Total: j.Total, OutTime: j.OutTime, Speed: j.Speed, FPS: j.FPS}
}
func (j *Job) set(f func(*Job)) { j.mu.Lock(); f(j); j.mu.Unlock() }

func randHex(n int) string { b := make([]byte, n); rand.Read(b); return hex.EncodeToString(b) }

func norm(p string) string { return strings.ToLower(filepath.Clean(p)) }
func allow(p string) {
	allowMu.Lock()
	allowed[norm(p)] = true
	allowMu.Unlock()
}
func isAllowed(p string) bool {
	allowMu.Lock()
	defer allowMu.Unlock()
	n := norm(p)
	if allowed[n] {
		return true
	}
	for d := range allowDir {
		if strings.HasPrefix(n, d+string(filepath.Separator)) {
			return true
		}
	}
	return false
}

func dataDir() string {
	d := os.Getenv("LOCALAPPDATA")
	if d == "" {
		d = os.TempDir()
	}
	d = filepath.Join(d, "Wairua360")
	os.MkdirAll(d, 0o755)
	return d
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, err error) { writeJSON(w, 400, map[string]string{"error": err.Error()}) }

func readBody(r *http.Request, v any) error {
	return json.NewDecoder(io.LimitReader(r.Body, 512<<20)).Decode(v)
}

// ---------------------------------------------------------------- FFmpeg
type config struct {
	FFmpeg string `json:"ffmpeg"`
}

func loadConfig() config {
	var c config
	b, err := os.ReadFile(filepath.Join(dataDir(), "config.json"))
	if err == nil {
		json.Unmarshal(b, &c)
	}
	return c
}
func saveConfig(c config) {
	b, _ := json.MarshalIndent(c, "", "  ")
	os.WriteFile(filepath.Join(dataDir(), "config.json"), b, 0o644)
}

func findFFmpeg() string {
	if c := loadConfig(); c.FFmpeg != "" && fileExists(c.FFmpeg) {
		return c.FFmpeg
	}
	exe := "ffmpeg"
	if isWindows {
		exe = "ffmpeg.exe"
	}
	if self, err := os.Executable(); err == nil {
		for _, c := range []string{filepath.Join(filepath.Dir(self), exe), filepath.Join(filepath.Dir(self), "ffmpeg", "bin", exe)} {
			if fileExists(c) {
				return c
			}
		}
	}
	if p, err := exec.LookPath("ffmpeg"); err == nil {
		return p
	}
	if la := os.Getenv("LOCALAPPDATA"); la != "" {
		if c := filepath.Join(la, "Microsoft", "WinGet", "Links", exe); fileExists(c) {
			return c
		}
		if m, _ := filepath.Glob(filepath.Join(la, "Microsoft", "WinGet", "Packages", "*FFmpeg*", "*", "bin", exe)); len(m) > 0 {
			return m[0]
		}
	}
	for _, c := range []string{`C:\ffmpeg\bin\ffmpeg.exe`, `C:\Program Files\ffmpeg\bin\ffmpeg.exe`, `C:\ProgramData\chocolatey\bin\ffmpeg.exe`} {
		if fileExists(c) {
			return c
		}
	}
	return ""
}

func fileExists(p string) bool { st, err := os.Stat(p); return err == nil && !st.IsDir() }

// Comprueba qué codificadores por hardware funcionan de verdad (no solo si están compilados).
func probeEncoders() {
	if !probing.CompareAndSwap(false, true) {
		return
	}
	defer probing.Store(false)
	ff := findFFmpeg()
	encMu.Lock()
	probedFor, encReady = ff, false
	encMu.Unlock()
	var ok []string
	if ff != "" {
		for _, e := range []string{"hevc_nvenc", "h264_nvenc", "hevc_qsv", "h264_qsv", "hevc_amf", "h264_amf"} {
			cmd := exec.Command(ff, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=640x480:d=0.2", "-frames:v", "3", "-c:v", e, "-f", "null", "-")
			hideWindow(cmd)
			done := make(chan error, 1)
			if err := cmd.Start(); err != nil {
				continue
			}
			go func() { done <- cmd.Wait() }()
			select {
			case err := <-done:
				if err == nil {
					ok = append(ok, e)
				}
			case <-time.After(8 * time.Second):
				cmd.Process.Kill()
			}
		}
	}
	encMu.Lock()
	encoders, encReady = ok, true
	encMu.Unlock()
}

func newJob() *Job {
	j := &Job{ID: randHex(6), State: "running"}
	jobsMu.Lock()
	jobs[j.ID] = j
	jobsMu.Unlock()
	return j
}

// ---------------------------------------------------------------- ensamblado (inyección)
type part struct {
	S *int64 `json:"s"`
	E *int64 `json:"e"`
	D string `json:"d"`
}

func runWrite(j *Job, src, dst string, parts []part, removeSrc bool) {
	err := func() error {
		in, err := os.Open(src)
		if err != nil {
			return err
		}
		defer in.Close()
		tmp := dst + ".wairua-part"
		out, err := os.Create(tmp)
		if err != nil {
			return err
		}
		bw := bufio.NewWriterSize(out, 4<<20)
		buf := make([]byte, 4<<20)
		for _, p := range parts {
			if j.cancel.Load() {
				out.Close()
				os.Remove(tmp)
				return errors.New("cancelado")
			}
			if p.D != "" {
				b, err := base64.StdEncoding.DecodeString(p.D)
				if err != nil {
					return err
				}
				if _, err := bw.Write(b); err != nil {
					return err
				}
				j.set(func(j *Job) { j.Done += int64(len(b)) })
				continue
			}
			if p.S == nil || p.E == nil || *p.E < *p.S {
				return errors.New("plan inválido")
			}
			sr := io.NewSectionReader(in, *p.S, *p.E-*p.S)
			for {
				n, rerr := sr.Read(buf)
				if n > 0 {
					if _, err := bw.Write(buf[:n]); err != nil {
						return err
					}
					j.set(func(j *Job) { j.Done += int64(n) })
				}
				if rerr == io.EOF {
					break
				}
				if rerr != nil {
					return rerr
				}
				if j.cancel.Load() {
					break
				}
			}
		}
		if err := bw.Flush(); err != nil {
			out.Close()
			return err
		}
		if err := out.Close(); err != nil {
			return err
		}
		in.Close()
		os.Remove(dst)
		if err := os.Rename(tmp, dst); err != nil {
			return err
		}
		if removeSrc {
			os.Remove(src)
		}
		return nil
	}()
	j.set(func(j *Job) {
		if err != nil {
			j.State, j.Error = "error", err.Error()
		} else {
			j.State = "done"
		}
	})
}

// ---------------------------------------------------------------- servidor
func main() {
	logf, _ := os.OpenFile(filepath.Join(dataDir(), "wairua360.log"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if logf != nil {
		log.SetOutput(logf)
	}
	token = randHex(16)
	go probeEncoders()

	page, err := webFS.ReadFile("web/index.html")
	if err != nil {
		log.Fatal(err)
	}
	html := strings.Replace(string(page), "/*__WAIRUA_BOOT__*/", `window.WAIRUA_TOKEN="`+token+`";`, 1)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fatalBox("No se pudo abrir el servidor local: " + err.Error())
		return
	}
	addr := ln.Addr().String()
	host := addr

	mux := http.NewServeMux()
	guard := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Host != host {
				http.Error(w, "host no permitido", 403)
				return
			}
			t := r.Header.Get("X-Wairua")
			if t == "" {
				t = r.URL.Query().Get("t")
			}
			if t != token {
				http.Error(w, "no autorizado", 403)
				return
			}
			lastPing.Store(time.Now().Unix())
			h(w, r)
		}
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.Host != host || (r.URL.Path != "/" && r.URL.Path != "/index.html") {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		io.WriteString(w, html)
	})
	mux.HandleFunc("/api/ping", guard(func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, map[string]bool{"ok": true}) }))
	mux.HandleFunc("/api/info", guard(func(w http.ResponseWriter, r *http.Request) {
		ff := findFFmpeg()
		encMu.Lock()
		e, ready, pf := encoders, encReady, probedFor
		encMu.Unlock()
		if ff != "" && pf != ff {
			go probeEncoders()
			ready = false
		}
		writeJSON(w, 200, map[string]any{"app": true, "version": version, "ffmpeg": ff, "encoders": e, "encodersReady": ready, "os": osName})
	}))
	mux.HandleFunc("/api/open", guard(func(w http.ResponseWriter, r *http.Request) {
		var q struct{ Kind string }
		readBody(r, &q)
		paths, err := openDialog(q.Kind, lastDir)
		if err != nil {
			fail(w, err)
			return
		}
		var files []map[string]any
		for _, p := range paths {
			st, err := os.Stat(p)
			if err != nil || st.IsDir() {
				continue
			}
			allow(p)
			lastDir = filepath.Dir(p)
			files = append(files, map[string]any{"path": p, "name": filepath.Base(p), "size": st.Size()})
		}
		writeJSON(w, 200, map[string]any{"files": files})
	}))
	mux.HandleFunc("/api/save", guard(func(w http.ResponseWriter, r *http.Request) {
		var q struct{ Name, Ext string }
		readBody(r, &q)
		p, err := saveDialog(q.Name, q.Ext, lastDir)
		if err != nil {
			fail(w, err)
			return
		}
		if p != "" {
			allow(p)
			lastDir = filepath.Dir(p)
		}
		writeJSON(w, 200, map[string]string{"path": p})
	}))
	mux.HandleFunc("/api/folder", guard(func(w http.ResponseWriter, r *http.Request) {
		p, err := folderDialog(lastDir)
		if err != nil {
			fail(w, err)
			return
		}
		if p != "" {
			allowMu.Lock()
			allowDir[norm(p)] = true
			allowMu.Unlock()
		}
		writeJSON(w, 200, map[string]string{"path": p})
	}))
	mux.HandleFunc("/api/stat", guard(func(w http.ResponseWriter, r *http.Request) {
		var q struct{ Path string }
		readBody(r, &q)
		if !isAllowed(q.Path) {
			fail(w, errors.New("ruta no autorizada"))
			return
		}
		st, err := os.Stat(q.Path)
		if err != nil {
			fail(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"path": q.Path, "name": filepath.Base(q.Path), "size": st.Size()})
	}))
	mux.HandleFunc("/api/stream", guard(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Query().Get("path")
		if !isAllowed(p) {
			http.Error(w, "ruta no autorizada", 403)
			return
		}
		f, err := os.Open(p)
		if err != nil {
			http.Error(w, err.Error(), 404)
			return
		}
		defer f.Close()
		st, _ := f.Stat()
		ext := strings.ToLower(filepath.Ext(p))
		switch ext {
		case ".jpg", ".jpeg", ".insp":
			w.Header().Set("Content-Type", "image/jpeg")
		case ".webm":
			w.Header().Set("Content-Type", "video/webm")
		case ".mkv":
			w.Header().Set("Content-Type", "video/x-matroska")
		default:
			w.Header().Set("Content-Type", "video/mp4")
		}
		w.Header().Set("Cache-Control", "no-store")
		http.ServeContent(w, r, "", st.ModTime(), f)
	}))
	mux.HandleFunc("/api/write", guard(func(w http.ResponseWriter, r *http.Request) {
		var q struct {
			Src, Dst  string
			Parts     []part
			RemoveSrc bool
		}
		if err := readBody(r, &q); err != nil {
			fail(w, err)
			return
		}
			if !isAllowed(q.Src) || !isAllowed(q.Dst) {
			if !isAllowed(q.Src) {
				fail(w, errors.New("ruta de origen no autorizada"))
				return
			}
			// destino derivado del origen o de una carpeta elegida (cola / taller)
			if !strings.EqualFold(filepath.Dir(q.Dst), filepath.Dir(q.Src)) {
				fail(w, errors.New("ruta de destino no autorizada"))
				return
			}
		}
		if norm(q.Src) == norm(q.Dst) {
			fail(w, errors.New("el destino no puede ser el archivo de origen"))
			return
		}
		if !isAllowed(q.Dst) {
			// destino derivado: nunca sobrescribir un archivo existente
			q.Dst = uniquePath(q.Dst)
		}
		allow(q.Dst)
		j := newJob()
		var total int64
		for _, p := range q.Parts {
			if p.D != "" {
				total += int64(base64.StdEncoding.DecodedLen(len(p.D)))
			} else if p.S != nil && p.E != nil {
				total += *p.E - *p.S
			}
		}
		j.Total = total
		go runWrite(j, q.Src, q.Dst, q.Parts, q.RemoveSrc)
		writeJSON(w, 200, map[string]string{"id": j.ID, "dst": q.Dst})
	}))
	mux.HandleFunc("/api/ffmpeg", guard(func(w http.ResponseWriter, r *http.Request) {
		var q struct {
			Args    []string
			Output  string
			Input   string
			Overlay string
		}
		if err := readBody(r, &q); err != nil {
			fail(w, err)
			return
		}
		ff := findFFmpeg()
		if ff == "" {
			fail(w, errors.New("FFmpeg no está instalado"))
			return
		}
		if !isAllowed(q.Input) || !isAllowed(q.Output) {
			fail(w, errors.New("ruta no autorizada"))
			return
		}
		var overlay string
		if q.Overlay != "" {
			b, err := base64.StdEncoding.DecodeString(q.Overlay)
			if err != nil {
				fail(w, err)
				return
			}
			overlay = filepath.Join(dataDir(), "parche_"+randHex(4)+".png")
			if err := os.WriteFile(overlay, b, 0o644); err != nil {
				fail(w, err)
				return
			}
		}
		args := []string{"-progress", "pipe:1", "-nostats"}
		for _, a := range q.Args {
			switch a {
			case "{SALIDA}":
				a = q.Output
			case "{PARCHE}", "{CAPA}":
				a = overlay
			}
			args = append(args, a)
		}
		j := newJob()
		go runFFmpeg(j, ff, args, overlay)
		writeJSON(w, 200, map[string]string{"id": j.ID})
	}))
	mux.HandleFunc("/api/job", guard(func(w http.ResponseWriter, r *http.Request) {
		jobsMu.Lock()
		j := jobs[r.URL.Query().Get("id")]
		jobsMu.Unlock()
		if j == nil {
			fail(w, errors.New("trabajo no encontrado"))
			return
		}
		writeJSON(w, 200, j.snapshot())
	}))
	mux.HandleFunc("/api/cancel", guard(func(w http.ResponseWriter, r *http.Request) {
		var q struct{ ID string }
		readBody(r, &q)
		jobsMu.Lock()
		j := jobs[q.ID]
		jobsMu.Unlock()
		if j != nil {
			j.cancel.Store(true)
			j.mu.Lock()
			if j.cmd != nil && j.cmd.Process != nil {
				j.cmd.Process.Kill()
			}
			j.mu.Unlock()
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
	}))
	mux.HandleFunc("/api/reveal", guard(func(w http.ResponseWriter, r *http.Request) {
		var q struct{ Path string }
		readBody(r, &q)
		if !isAllowed(q.Path) {
			fail(w, errors.New("ruta no autorizada"))
			return
		}
		reveal(q.Path)
		writeJSON(w, 200, map[string]bool{"ok": true})
	}))
	mux.HandleFunc("/api/resolve", guard(func(w http.ResponseWriter, r *http.Request) {
		var q struct {
			Name string
			Size int64
		}
		readBody(r, &q)
		p := resolveFile(q.Name, q.Size)
		if p != "" {
			allow(p)
			lastDir = filepath.Dir(p)
		}
		writeJSON(w, 200, map[string]any{"path": p, "name": q.Name, "size": q.Size})
	}))
	mux.HandleFunc("/api/locate-ffmpeg", guard(func(w http.ResponseWriter, r *http.Request) {
		paths, err := openDialog("exe", "")
		if err != nil {
			fail(w, err)
			return
		}
		if len(paths) == 0 {
			writeJSON(w, 200, map[string]string{"ffmpeg": ""})
			return
		}
		p := paths[0]
		if !strings.EqualFold(filepath.Base(p), "ffmpeg.exe") && !strings.EqualFold(filepath.Base(p), "ffmpeg") {
			fail(w, errors.New("elige el archivo ffmpeg.exe (está en la carpeta bin de FFmpeg)"))
			return
		}
		cmd := exec.Command(p, "-hide_banner", "-version")
		hideWindow(cmd)
		if out, err := cmd.Output(); err != nil || !strings.Contains(string(out), "ffmpeg") {
			fail(w, errors.New("ese archivo no responde como FFmpeg"))
			return
		}
		c := loadConfig()
		c.FFmpeg = p
		saveConfig(c)
		go probeEncoders()
		writeJSON(w, 200, map[string]string{"ffmpeg": p})
	}))
	mux.HandleFunc("/api/install-ffmpeg", guard(func(w http.ResponseWriter, r *http.Request) {
		if err := installFFmpeg(); err != nil {
			fail(w, err)
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
	}))

	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go srv.Serve(ln)
	url := "http://" + addr + "/"
	log.Println("WAIRUA 360 Studio en", url)

	if os.Getenv("WAIRUA_NO_BROWSER") != "" {
		fmt.Println(url + "?t=" + token)
		select {}
	}
	exited, standalone := launchWindow(url)
	if standalone {
		// La ventana es un proceso propio: al cerrarla, salimos.
		start := time.Now()
		<-exited
		if time.Since(start) > 4*time.Second {
			os.Exit(0)
		}
	}
	// Modo latido: salir cuando la página deje de llamar.
	lastPing.Store(time.Now().Unix() + 60)
	for {
		time.Sleep(5 * time.Second)
		if busy() {
			continue
		}
		if time.Now().Unix()-lastPing.Load() > 45 {
			os.Exit(0)
		}
	}
}

func busy() bool {
	jobsMu.Lock()
	defer jobsMu.Unlock()
	for _, j := range jobs {
		if j.snapshot().State == "running" {
			return true
		}
	}
	return false
}

func runFFmpeg(j *Job, ff string, args []string, overlay string) {
	cmd := exec.Command(ff, args...)
	hideWindow(cmd)
	stdout, _ := cmd.StdoutPipe()
	var tail strings.Builder
	var tailMu sync.Mutex
	stderr, _ := cmd.StderrPipe()
	j.set(func(j *Job) { j.cmd = cmd })
	if err := cmd.Start(); err != nil {
		j.set(func(j *Job) { j.State, j.Error = "error", err.Error() })
		return
	}
	go func() {
		sc := bufio.NewScanner(stderr)
		for sc.Scan() {
			tailMu.Lock()
			tail.WriteString(sc.Text() + "\n")
			if tail.Len() > 8000 {
				s := tail.String()
				tail.Reset()
				tail.WriteString(s[len(s)-4000:])
			}
			tailMu.Unlock()
		}
	}()
	sc := bufio.NewScanner(stdout)
	for sc.Scan() {
		k, v, ok := strings.Cut(sc.Text(), "=")
		if !ok {
			continue
		}
		switch k {
		case "out_time_us", "out_time_ms":
			if n, err := strconv.ParseFloat(v, 64); err == nil {
				j.set(func(j *Job) { j.OutTime = n / 1e6 })
			}
		case "speed":
			j.set(func(j *Job) { j.Speed = strings.TrimSpace(v) })
		case "fps":
			j.set(func(j *Job) { j.FPS = v })
		}
	}
	err := cmd.Wait()
	if overlay != "" {
		os.Remove(overlay)
	}
	j.set(func(j *Job) {
		switch {
		case j.cancel.Load():
			j.State = "cancelled"
		case err != nil:
			tailMu.Lock()
			t := strings.TrimSpace(tail.String())
			tailMu.Unlock()
			if len(t) > 1500 {
				t = t[len(t)-1500:]
			}
			j.State, j.Error = "error", err.Error()+"\n"+t
		default:
			j.State = "done"
		}
	})
}

func uniquePath(p string) string {
	if _, err := os.Stat(p); err != nil {
		return p
	}
	ext := filepath.Ext(p)
	base := strings.TrimSuffix(p, ext)
	for i := 2; i < 1000; i++ {
		c := fmt.Sprintf("%s (%d)%s", base, i, ext)
		if _, err := os.Stat(c); err != nil {
			return c
		}
	}
	return p
}

// Busca un archivo arrastrado (nombre + tamaño exactos) en las carpetas habituales del usuario.
func resolveFile(name string, size int64) string {
	if name == "" || strings.ContainsAny(name, `/\\`) {
		return ""
	}
	home, _ := os.UserHomeDir()
	var roots []string
	if lastDir != "" {
		roots = append(roots, lastDir)
	}
	for _, d := range []string{"Downloads", "Desktop", "Videos", "Pictures", "Documents", "Escritorio", "OneDrive"} {
		roots = append(roots, filepath.Join(home, d))
	}
	if od := os.Getenv("OneDrive"); od != "" {
		roots = append(roots, od)
	}
	deadline := time.Now().Add(12 * time.Second)
	found := ""
	stop := errors.New("stop")
	for _, root := range roots {
		base := strings.Count(filepath.Clean(root), string(filepath.Separator))
		filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
			if found != "" || time.Now().After(deadline) {
				return stop
			}
			if err != nil {
				if d != nil && d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if d.IsDir() {
				n := d.Name()
				if strings.HasPrefix(n, ".") || n == "node_modules" || n == "AppData" || strings.Count(p, string(filepath.Separator))-base > 5 {
					return filepath.SkipDir
				}
				return nil
			}
			if strings.EqualFold(d.Name(), name) {
				if st, err := d.Info(); err == nil && st.Size() == size {
					found = p
					return stop
				}
			}
			return nil
		})
		if found != "" {
			break
		}
	}
	return found
}
