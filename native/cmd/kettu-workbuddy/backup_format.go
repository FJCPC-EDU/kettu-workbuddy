package main

import (
	"bytes"
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"kettu-workbuddy/native/protocol"
)

const (
	backupFormat      = "workbuddy-accounts"
	backupVersion     = 2
	backupMaxAccounts = 500
	backupMaxBytes    = 512 << 10
)

// These are profiles, never grants. Local IDs and all authorization, device,
// usage and task state are intentionally absent, including for older backups.
type backupDocument struct {
	Format     string          `json:"format"`
	Version    int             `json:"version"`
	ExportedAt string          `json:"exportedAt"`
	Count      int             `json:"count"`
	Mode       string          `json:"mode"`
	Accounts   []backupAccount `json:"accounts"`
}

type backupAccount struct {
	Site           string      `json:"site"`
	UID            string      `json:"uid"`
	Name           string      `json:"name"`
	EnterpriseID   string      `json:"enterpriseId"`
	EnterpriseName string      `json:"enterpriseName"`
	Tags           []string    `json:"tags"`
	Routing        backupRoute `json:"routing"`
}

type backupRoute struct {
	Enabled bool `json:"enabled"`
	Order   int  `json:"order"`
	Weight  int  `json:"weight"`
	Manual  bool `json:"manual"` // selected on this site, remapped to a fresh local ID
}

var (
	backupModes       = []string{"smart", "order", "drain", "pace-drain", "rotate", "usage", "pace", "weight", "fast", "cheap", "expiring", "free-cheap", "fit", "free", "manual"}
	backupID          = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.@:+-]{0,127}$`)
	unsafeProfileText = regexp.MustCompile(`(?i)[\p{Cc}\x{2028}-\x{202e}\x{2066}-\x{2069}\x{feff}\x{fffd}]|://|\bbearer\s|\b(?:ck_|pt_|sk-)[\w.-]{6,}|\beyJ[\w-]+\.[\w-]+\.`)
)

func validBackupID(id string) bool {
	return backupID.MatchString(id) && id != "__proto__" && id != "prototype" && id != "constructor" && !unsafeProfileText.MatchString(id)
}

func validBackupText(value string, limit int) bool {
	return strings.TrimSpace(value) == value && utf8.RuneCountInString(value) <= limit && !unsafeProfileText.MatchString(value)
}

func (a backupAccount) valid() bool {
	if a.Site != "workbuddy" && a.Site != "workbuddy-ai" || !validBackupID(a.UID) ||
		a.EnterpriseID != "" && !validBackupID(a.EnterpriseID) || a.EnterpriseID == "" && a.EnterpriseName != "" ||
		!validBackupText(a.Name, 260) || !validBackupText(a.EnterpriseName, 260) || a.Tags == nil || len(a.Tags) > 32 ||
		a.Routing.Order < 0 || a.Routing.Order > 10000 || a.Routing.Weight < 1 || a.Routing.Weight > 1000 {
		return false
	}
	for i, tag := range a.Tags {
		if tag == "" || !validBackupText(tag, 64) || slices.Contains(a.Tags[:i], tag) {
			return false
		}
	}
	return true
}

func backupTime(raw json.RawMessage) (string, bool) {
	var s string
	if json.Unmarshal(raw, &s) != nil || !strings.HasSuffix(s, "Z") {
		return "", false
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	return s, err == nil && t.UnixMilli() > 0
}

// Only the old plugin's v1 schema is recognized. Validate legacy scalar types,
// then discard them here, before a profile can cross the native message pipe.
// A key-derived anonymous UID can itself contain a key suffix. Skip that row.
func legacyBackupRow(data []byte, row *backupAccount, secrets map[string]bool) (skip, ok bool) {
	fields, ok := protocol.ExactObject(data, "site", "uid", "name", "enterpriseId", "enterpriseName",
		"domain", "tokenType", "access", "refresh", "expired", "identity", "expires", "refreshExpiresAt",
		"createdAt", "loginAt", "accessLifeMs", "expiredReason", "source", "kind", "key")
	if !ok || json.Unmarshal(fields["site"], &row.Site) != nil ||
		fields["enterpriseId"] != nil && json.Unmarshal(fields["enterpriseId"], &row.EnterpriseID) != nil ||
		fields["enterpriseName"] != nil && json.Unmarshal(fields["enterpriseName"], &row.EnterpriseName) != nil {
		return false, false
	}
	// Older browser logins stored who.uid verbatim and sometimes used it
	// as the name. Never round a numeric UID through a floating point value.
	if json.Unmarshal(fields["uid"], &row.UID) != nil {
		var n uint64
		if json.Unmarshal(fields["uid"], &n) != nil || n == 0 || n > 1<<53-1 {
			return false, false
		}
		row.UID = string(fields["uid"])
	}
	if bytes.Equal(fields["name"], fields["uid"]) {
		row.Name = row.UID
	} else if json.Unmarshal(fields["name"], &row.Name) != nil {
		return false, false
	}
	if !row.valid() {
		return false, false
	}
	for key, value := range fields {
		switch key {
		case "site", "uid", "name", "enterpriseId", "enterpriseName":
			continue
		case "expired":
			var expired bool
			if json.Unmarshal(value, &expired) != nil {
				return false, false
			}
		case "accessLifeMs":
			var n int64
			if json.Unmarshal(value, &n) != nil || n <= 0 {
				return false, false
			}
		case "expires", "refreshExpiresAt", "createdAt", "loginAt":
			if _, ok := backupTime(value); !ok {
				return false, false
			}
		default:
			var s string
			if json.Unmarshal(value, &s) != nil || len(s) > 16384 {
				return false, false
			}
			if key == "source" || key == "kind" {
				if s != "key" {
					return false, false
				}
				skip = true
			}
			if (key == "access" || key == "refresh" || key == "key") && s != "" {
				secrets[s] = true
			}
		}
	}
	return skip || strings.HasPrefix(row.UID, "anonymous_"), true
}

func decodeBackup(data []byte, version int) (*backupDocument, error) {
	if len(data) > backupMaxBytes {
		return nil, errBackupSize
	}
	fields, ok := protocol.ExactObject(data, "format", "version", "exportedAt", "count", "mode", "accounts")
	var doc backupDocument
	if !ok || json.Unmarshal(fields["format"], &doc.Format) != nil || doc.Format != backupFormat ||
		json.Unmarshal(fields["version"], &doc.Version) != nil || doc.Version != version ||
		json.Unmarshal(fields["count"], &doc.Count) != nil || doc.Count < 1 {
		return nil, errBackupInvalid
	}
	if doc.Count > backupMaxAccounts {
		return nil, errBackupSize
	}
	doc.ExportedAt, ok = backupTime(fields["exportedAt"])
	if !ok || version != 1 && version != backupVersion || version == 1 && fields["mode"] != nil ||
		version == backupVersion && (json.Unmarshal(fields["mode"], &doc.Mode) != nil || !slices.Contains(backupModes, doc.Mode)) {
		return nil, errBackupInvalid
	}
	var rows []json.RawMessage
	if json.Unmarshal(fields["accounts"], &rows) != nil || len(rows) != doc.Count {
		return nil, errBackupInvalid
	}
	doc.Accounts = make([]backupAccount, 0, len(rows))
	manual := map[string][2]string{}
	secrets := map[string]bool{}
	for _, raw := range rows {
		var row backupAccount
		if version == 1 {
			row.Tags = []string{}
			row.Routing = backupRoute{Enabled: true, Weight: 1}
			skip, valid := legacyBackupRow(raw, &row, secrets)
			if !valid {
				return nil, errBackupInvalid
			}
			if skip {
				continue
			}
		} else {
			profile, ok := protocol.ExactObject(raw, "site", "uid", "name", "enterpriseId", "enterpriseName", "tags", "routing")
			if !ok || len(profile) != 7 || json.Unmarshal(raw, &row) != nil || !row.valid() || strings.HasPrefix(row.UID, "anonymous_") {
				return nil, errBackupInvalid
			}
			route, ok := protocol.ExactObject(profile["routing"], "enabled", "order", "weight", "manual")
			if !ok || len(route) != 4 {
				return nil, errBackupInvalid
			}
			if row.Routing.Manual {
				key := [2]string{row.UID, row.EnterpriseID}
				if prev, exists := manual[row.Site]; exists && prev != key {
					return nil, errBackupInvalid
				}
				manual[row.Site] = key
			}
		}
		doc.Accounts = append(doc.Accounts, row)
	}
	// A v1 file must not smuggle any row's discarded grant into display fields.
	for _, row := range doc.Accounts {
		for s := range secrets {
			for _, field := range []string{row.UID, row.Name, row.EnterpriseID, row.EnterpriseName} {
				if field == s || len(s) >= 8 && strings.Contains(field, s) {
					return nil, errBackupInvalid
				}
			}
		}
	}
	return &doc, nil
}
