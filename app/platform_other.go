//go:build !windows

package main

import (
	"errors"
	"os"
	"os/exec"
	"strings"
)

const isWindows = false
const osName = "other"

func hideWindow(cmd *exec.Cmd) {}

// En otros sistemas (pruebas) los diálogos se simulan con variables de entorno.
func openDialog(kind, dir string) ([]string, error) {
	if v := os.Getenv("WAIRUA_TEST_OPEN"); v != "" {
		return strings.Split(v, ";"), nil
	}
	return nil, errors.New("diálogos solo disponibles en Windows")
}
func saveDialog(name, ext, dir string) (string, error) {
	if v := os.Getenv("WAIRUA_TEST_SAVEDIR"); v != "" {
		return v + "/" + name, nil
	}
	return "", errors.New("diálogos solo disponibles en Windows")
}
func folderDialog(dir string) (string, error) { return os.Getenv("WAIRUA_TEST_SAVEDIR"), nil }
func reveal(p string)                        {}
func installFFmpeg() error                   { return errors.New("solo en Windows") }
func launchWindow(url string) (<-chan struct{}, bool) {
	exec.Command("xdg-open", url).Start()
	return make(chan struct{}), false
}
func fatalBox(msg string) { println(msg) }
