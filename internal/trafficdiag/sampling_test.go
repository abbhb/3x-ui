package trafficdiag

import (
	"bytes"
	"compress/gzip"
	"io"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestSamplingPolicyPersistsWithoutCaptureWindow(t *testing.T) {
	root := filepath.Join(t.TempDir(), Directory)
	missing, err := ReadSamplingPolicy(root)
	if err != nil || missing.Rate != 0 {
		t.Fatalf("new service policy: %+v, %v", missing, err)
	}
	want := SamplingPolicy{Rate: 100, Node: "node-4", Clients: map[string]int{"fixture@example.test": 4}}
	if err := SaveSamplingPolicy(root, want); err != nil {
		t.Fatal(err)
	}
	got, err := ReadSamplingPolicy(root)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("saved policy: %+v, %v", got, err)
	}
	if err := SaveSamplingPolicy(root, SamplingPolicy{Rate: 101}); err == nil {
		t.Fatal("invalid rate was accepted")
	}
}

func TestSamplingArchivesArePrivateCompressedAndScoped(t *testing.T) {
	root := filepath.Join(t.TempDir(), Directory)
	now := time.Now().UTC().Truncate(time.Millisecond)
	sample := []byte("{\"event\":\"request\",\"client_id\":2}\n")
	if err := WriteSampleArchive(root, 1, now.Add(-SampleRetention-time.Hour), []byte("{}\n")); err != nil {
		t.Fatal(err)
	}
	if err := WriteSampleArchive(root, 2, now, sample); err != nil {
		t.Fatal(err)
	}
	if err := WriteSampleArchive(root, 3, now.Add(time.Second), []byte("{}\n")); err != nil {
		t.Fatal(err)
	}
	all, err := ListSampleArchives(root, 0)
	if err != nil || len(all) != 2 || all[0].ClientID != 3 {
		t.Fatalf("archive list/retention: %+v, %v", all, err)
	}
	rows, err := ListSampleArchives(root, 2)
	if err != nil || len(rows) != 1 || !rows[0].ClosedAt.Equal(now) {
		t.Fatalf("client archive list: %+v, %v", rows, err)
	}
	body, err := ReadSampleArchive(root, rows[0].ID)
	if err != nil || int64(len(body)) != rows[0].Size {
		t.Fatalf("compressed archive: %d bytes, %v", len(body), err)
	}
	reader, err := gzip.NewReader(bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	decoded, err := io.ReadAll(reader)
	if err != nil || !bytes.Equal(decoded, sample) {
		t.Fatalf("archive payload: %q, %v", decoded, err)
	}
	if _, err := ReadSampleArchive(root, "../manual/capture"); err == nil {
		t.Fatal("archive accepted a relative path")
	}
	if err := WriteSampleArchive(root, 2, now, []byte(strings.Repeat("a", SampleChunkBytes+1))); err == nil {
		t.Fatal("archive accepted oversized data")
	}
}
