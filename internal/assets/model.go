package assets

import (
	"errors"
	"strings"
	"time"
)

type InputError string

func (err InputError) Error() string { return string(err) }

var ErrNotFound = errors.New("asset not found")

type Asset struct {
	ID                   string    `json:"id"`
	Name                 string    `json:"name"`
	Group                string    `json:"group"`
	Protocol             string    `json:"protocol"`
	Host                 string    `json:"host"`
	Port                 int       `json:"port"`
	Username             string    `json:"username"`
	Settings             Settings  `json:"settings"`
	CredentialType       string    `json:"credentialType"`
	CredentialConfigured bool      `json:"credentialConfigured"`
	CreatedAt            time.Time `json:"createdAt"`
	UpdatedAt            time.Time `json:"updatedAt"`
}

type Input struct {
	Name           string   `json:"name"`
	Group          string   `json:"group"`
	Protocol       string   `json:"protocol"`
	Host           string   `json:"host"`
	Port           int      `json:"port"`
	Username       string   `json:"username"`
	Settings       Settings `json:"settings"`
	CredentialType string   `json:"credentialType"`
	Password       string   `json:"password"`
	PrivateKey     string   `json:"privateKey"`
	Passphrase     string   `json:"passphrase"`
}

type Settings struct {
	RDP *RDPSettings `json:"rdp,omitempty"`
	VNC *VNCSettings `json:"vnc,omitempty"`
}

type RDPSettings struct {
	IgnoreCert *bool `json:"ignoreCert,omitempty"`
}

type VNCSettings struct {
	Encodings         string `json:"encodings,omitempty"`
	ColorDepth        int    `json:"colorDepth,omitempty"`
	Cursor            string `json:"cursor,omitempty"`
	WheelDirection    string `json:"wheelDirection,omitempty"`
	ClipboardEncoding string `json:"clipboardEncoding,omitempty"`
}

func (input *Input) Normalize() error {
	input.Name = strings.TrimSpace(input.Name)
	input.Group = strings.TrimSpace(input.Group)
	input.Protocol = strings.ToLower(strings.TrimSpace(input.Protocol))
	input.Host = strings.TrimSpace(input.Host)
	input.Username = strings.TrimSpace(input.Username)
	input.CredentialType = strings.ToLower(strings.TrimSpace(input.CredentialType))

	if input.Name == "" || input.Host == "" {
		return InputError("name and host are required")
	}
	if input.Group == "" {
		input.Group = "__default__"
	}
	defaultPort := DefaultPort(input.Protocol)
	if defaultPort == 0 {
		return InputError("protocol must be ssh, rdp, or vnc")
	}
	if input.Port == 0 {
		input.Port = defaultPort
	}
	if input.Port < 1 || input.Port > 65535 {
		return InputError("port must be between 1 and 65535")
	}
	if input.CredentialType == "" {
		input.CredentialType = "prompt"
	}
	if input.CredentialType != "prompt" && input.CredentialType != "password" && input.CredentialType != "private-key" {
		return InputError("credentialType must be prompt, password, or private-key")
	}
	if input.CredentialType == "private-key" && input.Protocol != "ssh" {
		return InputError("private-key credentials are only supported for SSH")
	}
	if input.Protocol != "rdp" || (input.Settings.RDP != nil && input.Settings.RDP.IgnoreCert == nil) {
		input.Settings.RDP = nil
	}
	if input.Protocol != "vnc" {
		input.Settings.VNC = nil
		return nil
	}
	if input.Settings.VNC == nil {
		return nil
	}

	settings := *input.Settings.VNC
	settings.Encodings = strings.ToLower(strings.TrimSpace(settings.Encodings))
	settings.Cursor = strings.ToLower(strings.TrimSpace(settings.Cursor))
	settings.WheelDirection = strings.ToLower(strings.TrimSpace(settings.WheelDirection))
	settings.ClipboardEncoding = strings.ToUpper(strings.TrimSpace(settings.ClipboardEncoding))
	if settings.Encodings != "" && settings.Encodings != "tight" {
		return InputError("VNC encodings must be tight")
	}
	switch settings.ColorDepth {
	case 0, 8, 16, 24, 32:
	default:
		return InputError("VNC colorDepth must be 8, 16, 24, or 32")
	}
	if settings.Cursor != "" && settings.Cursor != "remote" {
		return InputError("VNC cursor must be remote")
	}
	if settings.WheelDirection != "" && settings.WheelDirection != "reverse" {
		return InputError("VNC wheelDirection must be reverse")
	}
	if settings.ClipboardEncoding != "" && settings.ClipboardEncoding != "UTF-8" {
		return InputError("VNC clipboardEncoding must be UTF-8")
	}
	if settings == (VNCSettings{}) {
		input.Settings.VNC = nil
		return nil
	}
	input.Settings.VNC = &settings
	return nil
}

func DefaultPort(protocol string) int {
	switch protocol {
	case "ssh":
		return 22
	case "rdp":
		return 3389
	case "vnc":
		return 5900
	default:
		return 0
	}
}
