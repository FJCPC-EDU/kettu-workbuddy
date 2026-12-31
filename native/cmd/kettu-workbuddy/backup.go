package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"time"

	"kettu-workbuddy/native/protocol"
)

const (
	backupPurpose       = "Kettu.WorkBuddy/Accounts/v2/DPAPI-CurrentUser\n"
	backupFileLimit     = backupMaxBytes + 16<<10 // DPAPI overhead and fixed header
	backupDialogTimeout = 90 * time.Second
)

var (
	backupFileName       = regexp.MustCompile(`^workbuddy-accounts-([0-9]{8}-[0-9]{6})(?:-[1-9][0-9]{0,3})?\.(json|wbbackup)$`)
	backupRequestID      = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	errBackupInvalid     = errors.New("backup_invalid")
	errBackupSize        = errors.New("backup_size")
	errBackupRead        = errors.New("backup_read")
	errBackupWrite       = errors.New("backup_write")
	errBackupProtect     = errors.New("backup_protect")
	errBackupOpen        = errors.New("backup_unprotect")
	errBackupDialog      = errors.New("backup_dialog")
	errBackupUnavailable = errors.New("backup_unavailable")
)

// The only sources of paths are the Windows known folder and the user's
// single selection. Tests supply a temporary directory and a simulated choice.
type accountBackups struct {
	busy               atomic.Bool
	pick               func(context.Context) (string, error)
	downloads          func() string
	protect, unprotect func([]byte) ([]byte, error)
	publish            func(string, string) error
}

type backupSelection struct {
	FileName string          `json:"fileName"`
	Version  int             `json:"version"`
	Count    int             `json:"count"`
	Mode     string          `json:"mode"`
	Accounts []backupAccount `json:"accounts"`
}

// Run the modal dialog and disk work off the stdin loop. Do not hold the
// reverse proxy mutex. A timeout or shutdown can never deliver a late selection.
func (a *app) handleBackup(req protocol.Request) {
	export := protocol.CanonicalType(req.Type) == "backupexport"
	allowed := protocol.Request{Type: req.Type, ID: req.ID}
	limit := backupDialogTimeout
	if export {
		allowed.Data = req.Data
		limit = 12 * time.Second
	}
	if !backupRequestID.MatchString(req.ID) {
		return
	}
	if req != allowed || export && req.Data == "" {
		a.reply(req.ID, false, nil, errBackupInvalid.Error())
		return
	}
	b := a.backup
	if b == nil {
		a.reply(req.ID, false, nil, errBackupUnavailable.Error())
		return
	}
	if !b.busy.CompareAndSwap(false, true) {
		a.reply(req.ID, false, nil, "backup_busy")
		return
	}
	go a.runBackup(req, limit)
}

func (a *app) runBackup(req protocol.Request, limit time.Duration) {
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	// Some modal Windows calls can outlive WM_CLOSE. Bound the reply even
	// then, but keep the exclusive slot until the OS actually returns.
	done := make(chan struct{})
	var result any
	var err error
	go func() {
		defer close(done)
		defer a.backup.busy.Store(false)
		if req.Data != "" {
			result, err = a.backup.save(ctx, []byte(req.Data), time.Now())
		} else {
			result, err = a.backup.choose(ctx)
		}
	}()
	select {
	case <-a.quit:
		return
	case <-ctx.Done():
	case <-done:
	}
	if ctx.Err() != nil {
		a.reply(req.ID, false, nil, "backup_timeout")
		return
	}
	// Only constant codes may leave the process, never a path, OS error,
	// discarded v1 field or parser diagnostic.
	switch err {
	case nil:
		a.reply(req.ID, true, result, "")
	case errBackupInvalid, errBackupSize, errBackupRead, errBackupWrite, errBackupProtect, errBackupOpen, errBackupDialog, errBackupUnavailable:
		a.reply(req.ID, false, nil, err.Error())
	default:
		a.reply(req.ID, false, nil, "backup_failed")
	}
}

func (b *accountBackups) save(ctx context.Context, raw []byte, now time.Time) (any, error) {
	defer clear(raw)
	if ctx.Err() != nil {
		return nil, errBackupWrite
	}
	doc, err := decodeBackup(raw, backupVersion)
	if err != nil {
		return nil, err
	}
	// Serialize from the closed schema, never encrypt an opaque caller payload.
	plain, err := json.Marshal(doc)
	if err != nil || len(plain) > backupMaxBytes {
		return nil, errBackupSize
	}
	defer clear(plain)
	cipher, err := b.protect(plain)
	if err != nil || len(cipher) == 0 || len(cipher)+len(backupPurpose)+4 > backupFileLimit {
		return nil, errBackupProtect
	}
	dir := b.downloads()
	if !plainDirectory(dir) || ctx.Err() != nil {
		return nil, errBackupWrite
	}
	// Only ciphertext ever touches disk. MoveFileW publishes within this
	// directory without replacement, even if a competing process won the name.
	f, err := os.CreateTemp(dir, ".workbuddy-*.tmp")
	if err != nil {
		return nil, errBackupWrite
	}
	tmp := f.Name()
	defer func() {
		if tmp != "" {
			os.Remove(tmp)
		}
	}()
	header := binary.LittleEndian.AppendUint32([]byte(backupPurpose), uint32(len(cipher)))
	_, err = f.Write(append(header, cipher...))
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err != nil || closeErr != nil || !plainDirectory(dir) {
		return nil, errBackupWrite
	}
	stem := "workbuddy-accounts-" + now.UTC().Add(8*time.Hour).Format("20060102-150405")
	for n := 1; n <= 999 && ctx.Err() == nil; n++ {
		name := stem + ".wbbackup"
		if n > 1 {
			name = fmt.Sprintf("%s-%d.wbbackup", stem, n)
		}
		err := b.publish(tmp, filepath.Join(dir, name))
		if errors.Is(err, os.ErrExist) {
			continue
		}
		if err != nil {
			break
		}
		tmp = ""
		return map[string]any{"fileName": name, "count": doc.Count}, nil
	}
	return nil, errBackupWrite
}

func (b *accountBackups) choose(ctx context.Context) (any, error) {
	if ctx.Err() != nil {
		return nil, errBackupDialog
	}
	path, err := b.pick(ctx)
	if err != nil || ctx.Err() != nil {
		return nil, errBackupDialog
	}
	if path == "" {
		return map[string]bool{"cancelled": true}, nil
	}
	name := filepath.Base(path)
	match := backupFileName.FindStringSubmatch(name)
	if match == nil || filepath.Clean(path) != path || !localVolume(path) {
		return nil, errBackupInvalid
	}
	if _, err := time.Parse("20060102-150405", match[1]); err != nil {
		return nil, errBackupInvalid
	}
	if !plainDirectory(filepath.Dir(path)) {
		return nil, errBackupRead
	}
	f, err := openPlainFile(path)
	if err != nil {
		return nil, errBackupRead
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 {
		return nil, errBackupRead
	}
	if info.Size() > backupFileLimit {
		return nil, errBackupSize
	}
	raw, err := io.ReadAll(io.LimitReader(f, backupFileLimit+1))
	defer clear(raw)
	if err != nil || int64(len(raw)) != info.Size() || ctx.Err() != nil {
		return nil, errBackupRead
	}
	version := backupVersion
	if strings.HasSuffix(name, ".json") {
		version = 1
	} else {
		prefix := len(backupPurpose)
		if len(raw) <= prefix+4 || !bytes.HasPrefix(raw, []byte(backupPurpose)) ||
			int(binary.LittleEndian.Uint32(raw[prefix:])) != len(raw)-prefix-4 {
			return nil, errBackupInvalid
		}
		raw, err = b.unprotect(raw[prefix+4:])
		if err != nil {
			return nil, errBackupOpen
		}
		defer clear(raw)
	}
	doc, err := decodeBackup(raw, version)
	if err != nil {
		return nil, err
	}
	return backupSelection{name, doc.Version, doc.Count, doc.Mode, doc.Accounts}, nil
}
