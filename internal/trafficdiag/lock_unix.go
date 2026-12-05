//go:build linux || darwin

package trafficdiag

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
)

func lockRecorder(root string) (*os.File, error) {
	path := filepath.Join(root, ".core.lock")
	if _, err := os.Lstat(path); !os.IsNotExist(err) && !private(path, 0) {
		return nil, os.ErrPermission
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		file.Close()
		return nil, err
	}
	return file, nil
}

func ClaimRecorder(root string) (*os.File, error) {
	if err := ensureDirectory(root); err != nil {
		return nil, err
	}
	return lockRecorder(root)
}

func RecorderReady(root string) bool {
	if !private(root, os.ModeDir) {
		return false
	}
	file, err := lockRecorder(root)
	if file != nil {
		file.Close()
	}
	return errors.Is(err, syscall.EWOULDBLOCK)
}
