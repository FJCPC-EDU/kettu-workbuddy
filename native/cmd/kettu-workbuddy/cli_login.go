package main

import (
	"net/url"
	"regexp"
	"strings"
)

// The Windows CLI opens its own browser. Accept only the official China
// origins for this callback. Never open, persist, log or forward the URL.
func cliOfficialLoginURL(raw, state string) bool {
	if len(raw) > 8192 || strings.ContainsAny(raw, "\\\r\n\t ") {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Opaque != "" {
		return false
	}
	switch strings.ToLower(u.Host) {
	case "www.codebuddy.cn", "codebuddy.cn", "www.workbuddy.cn", "copilot.tencent.com", "wb.tencentbuddy.com":
	default:
		return false
	}
	query, err := url.ParseQuery(u.RawQuery)
	values, ok := query["state"]
	return err == nil && (!ok || (len(values) == 1 && values[0] != "" && (state == "" || state == values[0])))
}

// Only explicit login actions can discover a UID. The chat path always
// verifies an expected full UID before accepting any messages.
func (a *cliAccount) loginUID(expected, environment string) (string, string) {
	if expected == "" && a != nil {
		expected = a.UserID
	}
	if code := a.verify(expected, environment); code != "" {
		return "", code
	}
	return expected, ""
}

func (t *cliTurn) probeLogin(a *app, p *cliProcess, kind, expected string, discover bool) cliReply {
	init, code := p.initControl(true)
	if code != "" {
		return cliReply{Code: code}
	}
	uid, code := init.Account.loginUID(expected, init.Environment)
	if code != "" {
		return cliReply{Code: code}
	}
	reply := cliReply{Ready: true, Scoped: t.profile != ""}
	if discover {
		// An existing client may have claimed this UID during browser approval.
		a.mu.Lock()
		defer a.mu.Unlock()
		for _, other := range a.chats {
			if other != t && other.uid == uid {
				return cliReply{Code: "busy"}
			}
		}
		t.uid = uid
		reply.UID = uid
	}
	if kind == "clicatalog" {
		metadata, code := p.control("catalog", map[string]any{"subtype": "get_available_models"})
		if code != "" {
			return cliReply{Code: code}
		}
		models := init.catalog(metadata)
		if len(models) == 0 {
			return cliReply{Code: "model"}
		}
		reply.Models = &models
	}
	return reply
}

// initialize lists selectable IDs. get_available_models supplies the metadata.
// Decode a fixed subset, never the full model configuration or arbitrary maps.
type cliRawModel struct {
	ID                 string `json:"id"`
	Name               string `json:"name"`
	MaxInputTokens     int    `json:"maxInputTokens"`
	MaxOutputTokens    int    `json:"maxOutputTokens"`
	SupportsImages     *bool  `json:"supportsImages"`
	SupportsToolCall   *bool  `json:"supportsToolCall"`
	SupportsReasoning  *bool  `json:"supportsReasoning"`
	OnlyReasoning      bool   `json:"onlyReasoning"`
	DisabledMultimodal bool   `json:"disabledMultimodal"`
	Disabled           bool   `json:"disabled"`
	Credits            string `json:"credits"`
}

type cliCatalogModel struct {
	ID                string `json:"id"`
	Name              string `json:"name,omitempty"`
	MaxInputTokens    int    `json:"maxInputTokens,omitempty"`
	MaxOutputTokens   int    `json:"maxOutputTokens,omitempty"`
	SupportsImages    *bool  `json:"supportsImages,omitempty"`
	SupportsToolCall  *bool  `json:"supportsToolCall,omitempty"`
	SupportsReasoning *bool  `json:"supportsReasoning,omitempty"`
	Credits           string `json:"credits,omitempty"`
}

var cliCatalogName = regexp.MustCompile(`^[\p{L}\p{N} ._+()（）/-]{1,96}$`)
var cliCredits = regexp.MustCompile(`^[xX×]?[0-9]{1,6}(\.[0-9]{1,6})?$`)

func (init cliControl) catalog(metadata cliControl) []cliCatalogModel {
	available := make(map[string]bool)
	for _, m := range metadata.AvailableModels {
		available[m.ID] = true
	}
	raw := make(map[string]cliRawModel)
	for _, m := range metadata.RawModels {
		raw[m.ID] = m
	}
	var models []cliCatalogModel
	for _, entry := range init.Models {
		m, ok := raw[entry.ID]
		if !ok || m.Disabled || !cliModel.MatchString(entry.ID) || (len(available) > 0 && !available[entry.ID]) {
			continue
		}
		delete(raw, entry.ID)
		row := cliCatalogModel{ID: entry.ID, SupportsImages: m.SupportsImages, SupportsToolCall: m.SupportsToolCall, SupportsReasoning: m.SupportsReasoning}
		if m.DisabledMultimodal {
			row.SupportsImages = new(bool)
		}
		if m.OnlyReasoning {
			row.SupportsReasoning = &m.OnlyReasoning
		}
		if cliCatalogName.MatchString(m.Name) {
			row.Name = m.Name
		} else if cliCatalogName.MatchString(entry.Name) {
			row.Name = entry.Name
		}
		if m.MaxInputTokens > 0 && m.MaxInputTokens <= 1000000000 {
			row.MaxInputTokens = m.MaxInputTokens
		}
		if m.MaxOutputTokens > 0 && m.MaxOutputTokens <= 1000000000 {
			row.MaxOutputTokens = m.MaxOutputTokens
		}
		if cliCredits.MatchString(m.Credits) {
			row.Credits = m.Credits
		}
		models = append(models, row)
		if len(models) == 200 {
			break
		}
	}
	return models
}
