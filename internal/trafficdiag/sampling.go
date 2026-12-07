package trafficdiag

import (
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	SampleChunkBytes = 256 << 10
	SampleRetention  = 7 * 24 * time.Hour
	SampleDiskBytes  = 256 << 20

	SampleArchiveLimit = 2048
	maxSampleGzip      = SampleChunkBytes + 4096
	sampleConfigFile   = "sampling.json"
	sampleStatusFile   = "sampling-status.json"
	sampleDirectory    = "samples"
	sampleExtension    = ".ndjson.gz"
)

type SamplingPolicy struct {
	Rate    int            `json:"rate"`
	Node    string         `json:"node"`
	Clients map[string]int `json:"clients,omitempty"`
}

// SamplingStatus is the core's heartbeat, independent of the configured policy
// and of the manual recorder's lock (older cores hold that lock too).
type SamplingStatus struct {
	UpdatedAt time.Time `json:"updatedAt"`
	Rate      int       `json:"rate"`
	Archived  uint64    `json:"archived"`
	Dropped   uint64    `json:"dropped"`
	Error     string    `json:"error,omitempty"`
}

type SampleArchive struct {
	ID       string    `json:"id"`
	ClientID int       `json:"clientId"`
	ClosedAt time.Time `json:"closedAt"`
	Size     int64     `json:"bytes"`
}

func ReadSamplingPolicy(root string) (policy SamplingPolicy, err error) {
	err = readSampleJSON(root, sampleConfigFile, 4<<20, &policy)
	if errors.Is(err, os.ErrNotExist) {
		return SamplingPolicy{}, nil
	}
	if err == nil {
		err = validateSamplingPolicy(policy)
	}
	return
}

func SaveSamplingPolicy(root string, policy SamplingPolicy) error {
	if err := validateSamplingPolicy(policy); err != nil {
		return err
	}
	return writeSampleJSON(root, sampleConfigFile, policy)
}

func validateSamplingPolicy(policy SamplingPolicy) error {
	if policy.Rate < 0 || policy.Rate > 100 || len(policy.Node) > 100 ||
		(policy.Rate > 0 && policy.Node == "") || len(policy.Clients) > 10000 {
		return errors.New("invalid traffic sampling policy")
	}
	for email, id := range policy.Clients {
		if id <= 0 || len(email) == 0 || len(email) > 256 || strings.ContainsAny(email, "\r\n\x00") {
			return errors.New("invalid traffic sampling client")
		}
	}
	return nil
}

func ReadSamplingStatus(root string, now time.Time) *SamplingStatus {
	var status SamplingStatus
	if readSampleJSON(root, sampleStatusFile, 8192, &status) != nil ||
		status.UpdatedAt.After(now.Add(5*time.Second)) || now.Sub(status.UpdatedAt) > 15*time.Second ||
		!RecorderReady(root) {
		return nil
	}
	return &status
}

func SaveSamplingStatus(root string, status SamplingStatus) error {
	return writeSampleJSON(root, sampleStatusFile, status)
}

func readSampleJSON(root, name string, maxBytes int64, dst any) error {
	path := filepath.Join(root, name)
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 || info.Size() > maxBytes {
		return errors.New("invalid traffic sampling file")
	}
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil {
		return err
	}
	if int64(len(data)) > maxBytes {
		return errors.New("traffic sampling file is too large")
	}
	return json.Unmarshal(data, dst)
}

func writeSampleJSON(root, name string, value any) error {
	if err := ensureDirectory(root); err != nil {
		return err
	}
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return publishSampleFile(root, name, data)
}

func publishSampleFile(dir, name string, contents []byte) error {
	file, err := os.CreateTemp(dir, ".sample-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.Write(contents)
	if writeErr != nil {
		_ = file.Close()
		return writeErr
	}
	syncErr := file.Sync()
	closeErr := file.Close()
	if err := errors.Join(syncErr, closeErr); err != nil {
		return err
	}
	return os.Rename(file.Name(), filepath.Join(dir, name))
}

func parseSampleID(id string) (SampleArchive, bool) {
	fields := strings.Split(id, "-")
	if len(fields) != 3 || len(fields[0]) != 13 || !validID(fields[2]) {
		return SampleArchive{}, false
	}
	millis, timeErr := strconv.ParseInt(fields[0], 10, 64)
	clientID, idErr := strconv.Atoi(fields[1])
	if timeErr != nil || idErr != nil || clientID <= 0 || millis <= 0 ||
		strconv.Itoa(clientID) != fields[1] || strconv.FormatInt(millis, 10) != fields[0] {
		return SampleArchive{}, false
	}
	return SampleArchive{ID: id, ClientID: clientID, ClosedAt: time.UnixMilli(millis).UTC()}, true
}

func ListSampleArchives(root string, clientID int) ([]SampleArchive, error) {
	dir := filepath.Join(root, sampleDirectory)
	rows := []SampleArchive{}
	if _, err := os.Lstat(dir); errors.Is(err, os.ErrNotExist) {
		return rows, nil
	}
	if !private(dir, os.ModeDir) {
		return nil, errors.New("sampling archives directory must be private")
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		id, ok := strings.CutSuffix(entry.Name(), sampleExtension)
		if !ok {
			continue
		}
		row, ok := parseSampleID(id)
		if !ok || (clientID > 0 && row.ClientID != clientID) {
			continue
		}
		info, err := entry.Info()
		if err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0o077 == 0 &&
			info.Size() > 0 && info.Size() <= maxSampleGzip {
			row.Size = info.Size()
			rows = append(rows, row)
		}
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].ID > rows[j].ID })
	return rows, nil
}

func ReadSampleArchive(root, id string) ([]byte, error) {
	if _, ok := parseSampleID(id); !ok {
		return nil, errors.New("invalid sampling archive ID")
	}
	dir := filepath.Join(root, sampleDirectory)
	path := filepath.Join(dir, id+sampleExtension)
	if !private(dir, os.ModeDir) || !private(path, 0) {
		return nil, os.ErrNotExist
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	body, err := io.ReadAll(io.LimitReader(file, maxSampleGzip+1))
	if err == nil && len(body) > maxSampleGzip {
		return nil, errors.New("sampling archive is too large")
	}
	return body, err
}

func WriteSampleArchive(root string, clientID int, now time.Time, ndjson []byte) error {
	if clientID <= 0 || len(ndjson) == 0 || len(ndjson) > SampleChunkBytes || ndjson[len(ndjson)-1] != '\n' {
		return errors.New("invalid sampling archive data")
	}
	dir := filepath.Join(root, sampleDirectory)
	if err := ensureDirectory(root); err != nil {
		return err
	}
	if err := ensureDirectory(dir); err != nil {
		return err
	}
	var compressed bytes.Buffer
	writer, err := gzip.NewWriterLevel(&compressed, gzip.BestSpeed)
	if err != nil {
		return err
	}
	_, writeErr := writer.Write(ndjson)
	if err := errors.Join(writeErr, writer.Close()); err != nil {
		return err
	}
	if err := pruneSampleArchives(root, now, int64(compressed.Len())); err != nil {
		return err
	}
	var nonce [16]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return err
	}
	name := fmt.Sprintf("%d-%d-%s%s", now.UnixMilli(), clientID, hex.EncodeToString(nonce[:]), sampleExtension)
	return publishSampleFile(dir, name, compressed.Bytes())
}

// Account for the oldest segments last so recent archives are retained first.
func pruneSampleArchives(root string, now time.Time, incomingBytes int64) error {
	rows, err := ListSampleArchives(root, 0)
	if err != nil {
		return err
	}
	bytes, count := incomingBytes, 0
	if incomingBytes > 0 {
		count = 1
	}
	for _, row := range rows {
		if now.Sub(row.ClosedAt) <= SampleRetention && bytes+row.Size <= SampleDiskBytes && count < SampleArchiveLimit {
			bytes += row.Size
			count++
			continue
		}
		err := os.Remove(filepath.Join(root, sampleDirectory, row.ID+sampleExtension))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}

func PruneSampleArchives(root string, now time.Time) error {
	if err := pruneSampleArchives(root, now, 0); err != nil {
		return err
	}
	dir := filepath.Join(root, sampleDirectory)
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	// An interrupted atomic publish can leave a private temporary file.
	for _, entry := range entries {
		if !strings.HasPrefix(entry.Name(), ".sample-") {
			continue
		}
		info, err := entry.Info()
		if err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0o077 == 0 &&
			now.Sub(info.ModTime()) > time.Minute {
			if err := os.Remove(filepath.Join(dir, entry.Name())); err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
		}
	}
	return nil
}
