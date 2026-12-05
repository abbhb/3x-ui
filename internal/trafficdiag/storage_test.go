//go:build linux || darwin

package trafficdiag

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestNativeCaptureControlAndBoundedArchive(t *testing.T) {
	root := filepath.Join(t.TempDir(), Directory)
	lock, err := ClaimRecorder(root)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	now := time.Now().UTC()
	control := Control{
		ID: strings.Repeat("b", 32), ClientID: 17, Identity: "client@example.test", Node: "fixture",
		Start: now, End: now.Add(30 * time.Minute), MaxBytes: MaxBytes,
	}
	if err := Start(root, control); err != nil {
		t.Fatal(err)
	}
	if err := Start(root, control); err == nil {
		t.Fatal("overlapping client capture accepted")
	}
	if current, err := ReadControl(root, 17); err != nil || current.Identity != control.Identity {
		t.Fatalf("native control: %+v, %v", current, err)
	}
	if err := Stop(root, 17, control.ID, now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	base, _ := json.Marshal(marker{
		Version: 1, Event: "capture_started", CaptureID: control.ID,
		Identity: control.Identity, ClientID: 17, Node: "fixture", Timestamp: now,
	})
	data := append(append(base, '\n'), bytes.Repeat([]byte("{\"event\":\"request\"}\n"), 30000)...)
	path := filepath.Join(root, "17", control.ID+".jsonl")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	archives, err := List(root, 0, now)
	if err != nil || len(archives) != 1 || archives[0].State != "stopped" || archives[0].ClientID != 17 {
		t.Fatalf("catalog: %+v, %v", archives, err)
	}
	first, err := ReadPage(root, 17, control.ID, 0, int64(len(data)))
	if err != nil || first.Gap || first.Next >= first.End {
		t.Fatalf("archive did not page: next %d, end %d, gap %v, err %v", first.Next, first.End, first.Gap, err)
	}
	second, err := ReadPage(root, 17, control.ID, first.Next, first.End)
	if err != nil || second.Gap || second.Next != second.End || len(first.Rows)+len(second.Rows) != 30001 {
		t.Fatalf("second page: rows %d, next %d, end %d, gap %v, error %v", len(second.Rows), second.Next, second.End, second.Gap, err)
	}
	if _, err := ReadPage(root, 9, control.ID, 0, 0); err == nil {
		t.Fatal("archive opened under the wrong client")
	}
	if err := os.Symlink(path, filepath.Join(root, "17", strings.Repeat("a", 32)+".jsonl")); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadPage(root, 17, strings.Repeat("a", 32), 0, 0); err == nil {
		t.Fatal("an archive symlink was accepted")
	}
}
