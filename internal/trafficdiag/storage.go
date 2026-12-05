package trafficdiag

import (
	"bufio"
	"bytes"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	Directory = "traffic-diagnostics"
	EnvDir    = "XUI_TRAFFIC_DIAGNOSTICS_DIR"
	MaxBytes  = 128 << 20
	MaxLine   = 64 << 10
	pageBytes = 512 << 10
)

type Control struct {
	ID        string    `json:"capture_id"`
	ClientID  int       `json:"client_id"`
	Identity  string    `json:"identity"`
	Node      string    `json:"node"`
	Start     time.Time `json:"starts_at"`
	End       time.Time `json:"expires_at"`
	StoppedAt time.Time `json:"stopped_at"`
	MaxBytes  int64     `json:"max_bytes"`
}

type Archive struct {
	ID       string    `json:"id"`
	ClientID int       `json:"clientId"`
	Email    string    `json:"email"`
	Node     string    `json:"node"`
	Start    time.Time `json:"startedAt"`
	State    string    `json:"state"`
	Size     int64     `json:"bytes"`
}

type Page struct {
	Rows []json.RawMessage `json:"rows"`
	Next int64             `json:"next"`
	End  int64             `json:"end"`
	Gap  bool              `json:"gap"`
}

type marker struct {
	Version   int       `json:"version"`
	Event     string    `json:"event"`
	Outcome   string    `json:"outcome"`
	Identity  string    `json:"identity"`
	ClientID  int       `json:"client_id"`
	CaptureID string    `json:"capture_id"`
	Node      string    `json:"node"`
	Timestamp time.Time `json:"timestamp"`
}

const controlName = "capture.json"

var controlMu sync.Mutex

func (c Control) Valid(clientID int) bool {
	return clientID > 0 && c.ClientID == clientID && validID(c.ID) &&
		len(c.Identity) > 0 && len(c.Identity) <= 256 && !strings.ContainsAny(c.Identity, "\r\n\x00") &&
		len(c.Node) > 0 && len(c.Node) <= 100 && !c.Start.IsZero() && c.End.After(c.Start) &&
		c.End.Sub(c.Start) <= time.Hour && c.MaxBytes == MaxBytes
}

func validID(id string) bool {
	if len(id) != 32 || id != strings.ToLower(id) {
		return false
	}
	_, err := hex.DecodeString(id)
	return err == nil
}

func private(path string, kind os.FileMode) bool {
	info, err := os.Lstat(path)
	return err == nil && info.Mode().Type() == kind && info.Mode().Perm()&0o077 == 0
}

func ensureDirectory(path string) error {
	if err := os.MkdirAll(path, 0o700); err != nil {
		return err
	}
	if !private(path, os.ModeDir) {
		return fmt.Errorf("diagnostics directory must be private")
	}
	return nil
}

func ReadControl(root string, clientID int) (Control, error) {
	var c Control
	dir := filepath.Join(root, strconv.Itoa(clientID))
	path := filepath.Join(dir, controlName)
	if !private(root, os.ModeDir) || !private(dir, os.ModeDir) || !private(path, 0) {
		return c, os.ErrNotExist
	}
	file, err := os.Open(path)
	if err != nil {
		return c, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, 4097))
	if err != nil || len(data) > 4096 || json.Unmarshal(data, &c) != nil || !c.Valid(clientID) {
		return Control{}, errors.New("invalid diagnostic control")
	}
	return c, nil
}

func SaveControl(root string, c Control) error {
	if !c.Valid(c.ClientID) {
		return errors.New("invalid diagnostic control")
	}
	if err := ensureDirectory(root); err != nil {
		return err
	}
	parent := filepath.Join(root, strconv.Itoa(c.ClientID))
	if err := ensureDirectory(parent); err != nil {
		return err
	}
	file, err := os.CreateTemp(parent, ".capture-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	err = json.NewEncoder(file).Encode(c)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(file.Name(), filepath.Join(parent, controlName))
}

func Start(root string, c Control) error {
	controlMu.Lock()
	defer controlMu.Unlock()
	if !RecorderReady(root) {
		return errors.New("this service needs a running diagnostics-enabled Xray")
	}
	if previous, err := ReadControl(root, c.ClientID); err == nil {
		if previous.StoppedAt.IsZero() && c.Start.Before(previous.End) &&
			!closed(root, previous.ClientID, previous.ID) {
			return errors.New("this client already has an active capture on this service")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return SaveControl(root, c)
}

func Stop(root string, clientID int, id string, now time.Time) error {
	controlMu.Lock()
	defer controlMu.Unlock()
	c, err := ReadControl(root, clientID)
	if err != nil || c.ID != id {
		return errors.New("capture is no longer current")
	}
	if c.StoppedAt.IsZero() && now.Before(c.End) && !closed(root, clientID, id) {
		c.StoppedAt = now
		return SaveControl(root, c)
	}
	return nil
}

func archiveFile(root string, clientID int, id string) (*os.File, int64, error) {
	path := filepath.Join(root, strconv.Itoa(clientID), id+".jsonl")
	if clientID <= 0 || !validID(id) || !private(root, os.ModeDir) ||
		!private(filepath.Dir(path), os.ModeDir) || !private(path, 0) {
		return nil, 0, os.ErrNotExist
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, 0, err
	}
	info, err := file.Stat()
	if err != nil || info.Size() > MaxBytes || info.Size() == 0 {
		file.Close()
		return nil, 0, errors.New("invalid diagnostic archive")
	}
	return file, info.Size(), nil
}

func firstMarker(file *os.File, clientID int, id string) (marker, bool) {
	var m marker
	reader := bufio.NewReaderSize(file, MaxLine)
	line, err := reader.ReadSlice('\n')
	if err != nil || json.Unmarshal(line, &m) != nil {
		return m, false
	}
	return m, m.Version == 1 && (m.Event == "capture_started" || m.Event == "capture_resumed") &&
		m.ClientID == clientID && m.CaptureID == id && m.Identity != "" && !m.Timestamp.IsZero()
}

func lastMarker(file *os.File, size int64) marker {
	var m marker
	length := min(size, 2*MaxLine)
	data := make([]byte, length)
	if _, err := file.ReadAt(data, size-length); err == nil {
		last := bytes.LastIndexByte(data, '\n')
		if last >= 0 {
			index := bytes.LastIndexByte(data[:last], '\n') + 1
			_ = json.Unmarshal(data[index:last], &m)
		}
	}
	return m
}

func closed(root string, clientID int, id string) bool {
	file, size, err := archiveFile(root, clientID, id)
	if err != nil {
		return false
	}
	defer file.Close()
	return lastMarker(file, size).Event == "capture_finished"
}

func List(root string, clientID int, now time.Time) ([]Archive, error) {
	result := []Archive{}
	entries, err := os.ReadDir(root)
	if errors.Is(err, os.ErrNotExist) {
		return result, nil
	}
	if err != nil {
		return nil, err
	}
	if !private(root, os.ModeDir) {
		return nil, errors.New("diagnostics directory must be private")
	}
	for _, entry := range entries {
		id, err := strconv.Atoi(entry.Name())
		if err != nil || id <= 0 || (clientID > 0 && clientID != id) ||
			!entry.IsDir() || strconv.Itoa(id) != entry.Name() {
			continue
		}
		result = append(result, listClient(root, id, now)...)
	}
	slices.SortFunc(result, func(a, b Archive) int { return b.Start.Compare(a.Start) })
	return result, nil
}

func listClient(root string, clientID int, now time.Time) []Archive {
	parent := filepath.Join(root, strconv.Itoa(clientID))
	if !private(parent, os.ModeDir) {
		return nil
	}
	control, _ := ReadControl(root, clientID)
	files, _ := os.ReadDir(parent)
	result := []Archive{}
	found := false
	for _, entry := range files {
		captureID, ok := strings.CutSuffix(entry.Name(), ".jsonl")
		if !ok {
			continue
		}
		file, size, err := archiveFile(root, clientID, captureID)
		if err != nil {
			continue
		}
		first, valid := firstMarker(file, clientID, captureID)
		last := lastMarker(file, size)
		file.Close()
		if !valid {
			continue
		}
		item := Archive{
			ID: captureID, ClientID: clientID, Email: first.Identity, Node: first.Node,
			Start: first.Timestamp, Size: size, State: "interrupted",
		}
		if captureID == control.ID {
			found = true
			item.State = controlState(control, now, true)
		}
		if last.Event == "capture_finished" {
			item.State = last.Outcome
		}
		result = append(result, item)
	}
	if control.ID != "" && !found {
		result = append(result, Archive{
			ID: control.ID, ClientID: clientID, Email: control.Identity,
			Node: control.Node, Start: control.Start, State: controlState(control, now, false),
		})
	}
	return result
}

func controlState(c Control, now time.Time, started bool) string {
	switch {
	case !c.StoppedAt.IsZero():
		return "stopped"
	case !now.Before(c.End):
		return "expired"
	case !started:
		return "pending"
	default:
		return "recording"
	}
}

func ReadPage(root string, clientID int, id string, offset, end int64) (Page, error) {
	result := Page{Rows: []json.RawMessage{}}
	file, size, err := archiveFile(root, clientID, id)
	if err != nil {
		return result, err
	}
	defer file.Close()
	if _, ok := firstMarker(file, clientID, id); !ok {
		return result, os.ErrNotExist
	}
	if end == 0 {
		end = size
	}
	if offset < 0 || offset > end || end > size {
		return result, errors.New("invalid diagnostic archive range")
	}
	result.End, result.Next = end, offset
	reader := bufio.NewReaderSize(io.NewSectionReader(file, offset, end-offset), MaxLine)
	for result.Next-offset < pageBytes && result.Next < end {
		line, err := reader.ReadSlice('\n')
		result.Next += int64(len(line))
		if errors.Is(err, bufio.ErrBufferFull) {
			result.Gap = true
			continue
		}
		if err != nil {
			result.Gap = true
			result.Next = end
			break
		}
		if json.Valid(line) {
			result.Rows = append(result.Rows, bytes.Clone(bytes.TrimSpace(line)))
		} else {
			result.Gap = true
		}
	}
	return result, nil
}
