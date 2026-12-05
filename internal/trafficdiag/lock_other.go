//go:build !linux && !darwin

package trafficdiag

import "os"

func ClaimRecorder(string) (*os.File, error) { return nil, os.ErrInvalid }
func RecorderReady(string) bool              { return false }
