//go:build windows

package main

import (
	"encoding/base64"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

const isWindows = true
const osName = "windows"

func hideWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
}

func psQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

const psHead = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$o = New-Object System.Windows.Forms.Form
$o.TopMost = $true; $o.ShowInTaskbar = $false; $o.Opacity = 0
$o.StartPosition = 'CenterScreen'; $o.Width = 1; $o.Height = 1
$o.Show(); $o.Activate()
`

func runPS(script string) (string, error) {
	u := utf16.Encode([]rune(script))
	b := make([]byte, len(u)*2)
	for i, c := range u {
		b[i*2] = byte(c)
		b[i*2+1] = byte(c >> 8)
	}
	cmd := exec.Command("powershell.exe", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", base64.StdEncoding.EncodeToString(b))
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return "", errors.New("no se pudo abrir el diálogo de Windows: " + err.Error())
	}
	return strings.TrimSpace(strings.TrimPrefix(string(out), "\ufeff")), nil
}

func openDialog(kind, dir string) ([]string, error) {
	filter := "Vídeos 360 (*.mp4;*.mov;*.m4v;*.insv;*.mkv;*.webm)|*.mp4;*.mov;*.m4v;*.insv;*.mkv;*.webm|Todos los archivos (*.*)|*.*"
	title := "Abrir vídeos 360"
	if kind == "exe" {
		filter = "FFmpeg (ffmpeg.exe)|ffmpeg.exe|Programas (*.exe)|*.exe"
		title = "Localiza ffmpeg.exe"
	}
	if kind == "image" {
		filter = "Fotos 360 (*.jpg;*.jpeg;*.insp)|*.jpg;*.jpeg;*.insp|Todos los archivos (*.*)|*.*"
		title = "Abrir fotos 360"
	}
	multi := "$true"
	if kind == "exe" {
		multi = "$false"
	}
	s := psHead + `$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Multiselect = ` + multi + `; $d.Title = ` + psQuote(title) + `; $d.Filter = ` + psQuote(filter) + "\n"
	if dir != "" {
		s += "$d.InitialDirectory = " + psQuote(dir) + "\n"
	}
	s += `if ($d.ShowDialog($o) -eq 'OK') { $d.FileNames -join "` + "`n" + `" }
$o.Close()`
	out, err := runPS(s)
	if err != nil || out == "" {
		return nil, err
	}
	var res []string
	for _, l := range strings.Split(out, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			res = append(res, l)
		}
	}
	return res, nil
}

func saveDialog(name, ext, dir string) (string, error) {
	ext = strings.TrimPrefix(strings.ToLower(ext), ".")
	filter := "Vídeo MP4 (*.mp4)|*.mp4|Vídeo MOV (*.mov)|*.mov|Todos los archivos (*.*)|*.*"
	if ext == "mov" {
		filter = "Vídeo MOV (*.mov)|*.mov|Vídeo MP4 (*.mp4)|*.mp4|Todos los archivos (*.*)|*.*"
	}
	if ext == "jpg" || ext == "jpeg" {
		filter = "Foto JPEG (*.jpg)|*.jpg;*.jpeg|Todos los archivos (*.*)|*.*"
	}
	s := psHead + `$d = New-Object System.Windows.Forms.SaveFileDialog
$d.Title = 'Guardar archivo 360'; $d.OverwritePrompt = $true; $d.AddExtension = $true
$d.Filter = ` + psQuote(filter) + `; $d.FileName = ` + psQuote(name) + "\n"
	if dir != "" {
		s += "$d.InitialDirectory = " + psQuote(dir) + "\n"
	}
	s += `if ($d.ShowDialog($o) -eq 'OK') { $d.FileName }
$o.Close()`
	return runPS(s)
}

func folderDialog(dir string) (string, error) {
	s := psHead + `$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Carpeta donde guardar los archivos procesados'; $d.ShowNewFolderButton = $true
`
	if dir != "" {
		s += "$d.SelectedPath = " + psQuote(dir) + "\n"
	}
	s += `if ($d.ShowDialog($o) -eq 'OK') { $d.SelectedPath }
$o.Close()`
	return runPS(s)
}

func reveal(p string) {
	cmd := exec.Command("explorer.exe", "/select,", p)
	cmd.Start()
}

func installFFmpeg() error {
	cmd := exec.Command("cmd.exe", "/c", "start", "Instalar FFmpeg", "cmd.exe", "/k", "winget install -e --id Gyan.FFmpeg --accept-source-agreements --accept-package-agreements && echo. && echo FFmpeg instalado. Cierra esta ventana y vuelve a abrir WAIRUA 360 Studio.")
	return cmd.Start()
}

func findBrowser() string {
	var cands []string
	for _, env := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
		b := os.Getenv(env)
		if b == "" {
			continue
		}
		cands = append(cands, filepath.Join(b, "Microsoft", "Edge", "Application", "msedge.exe"))
	}
	for _, env := range []string{"ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"} {
		b := os.Getenv(env)
		if b == "" {
			continue
		}
		cands = append(cands, filepath.Join(b, "Google", "Chrome", "Application", "chrome.exe"))
	}
	for _, c := range cands {
		if fileExists(c) {
			return c
		}
	}
	return ""
}

// launchWindow abre la interfaz. Devuelve un canal que se cierra al cerrar la ventana
// y si ese proceso representa la ventana (modo app con perfil propio).
func launchWindow(url string) (<-chan struct{}, bool) {
	ch := make(chan struct{})
	if b := findBrowser(); b != "" {
		prof := filepath.Join(dataDir(), "ventana")
		cmd := exec.Command(b, "--app="+url, "--user-data-dir="+prof, "--window-size=1600,980",
			"--no-first-run", "--no-default-browser-check", "--disable-features=Translate,msEdgeSidebarV2", "--autoplay-policy=no-user-gesture-required")
		if err := cmd.Start(); err == nil {
			go func() { cmd.Wait(); close(ch) }()
			return ch, true
		}
	}
	shellOpen(url)
	return ch, false
}

var (
	shell32       = syscall.NewLazyDLL("shell32.dll")
	shellExecuteW = shell32.NewProc("ShellExecuteW")
	user32        = syscall.NewLazyDLL("user32.dll")
	messageBoxW   = user32.NewProc("MessageBoxW")
)

func shellOpen(url string) {
	verb, _ := syscall.UTF16PtrFromString("open")
	u, _ := syscall.UTF16PtrFromString(url)
	shellExecuteW.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(u)), 0, 0, 1)
}

func fatalBox(msg string) {
	t, _ := syscall.UTF16PtrFromString("WAIRUA 360 Studio")
	m, _ := syscall.UTF16PtrFromString(msg)
	messageBoxW.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), 0x10)
}
