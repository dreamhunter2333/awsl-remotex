package config

import (
	"reflect"
	"strings"
	"testing"

	"github.com/dreamhunter2333/awsl-remotex/internal/auth"
)

func TestLoadNamedOIDCProviders(t *testing.T) {
	t.Setenv("OIDC_PROVIDERS_TINYAUTH_NAME", "Tinyauth")
	t.Setenv("OIDC_PROVIDERS_TINYAUTH_ISSUER", "https://auth.example.test")
	t.Setenv("OIDC_PROVIDERS_TINYAUTH_CLIENT_ID", "remotex")
	t.Setenv("OIDC_PROVIDERS_TINYAUTH_CLIENT_SECRET", "fixture")
	t.Setenv("OIDC_PROVIDERS_TINYAUTH_REDIRECT_URL", "https://remotex.example.test/auth/callback/tinyauth")
	t.Setenv("OIDC_PROVIDERS_WORK_SSO_NAME", "Work SSO")
	t.Setenv("OIDC_PROVIDERS_WORK_SSO_ISSUER", "https://work.example.test")

	want := []auth.OIDCConfig{
		{ID: "tinyauth", Name: "Tinyauth", Issuer: "https://auth.example.test",
			ClientID: "remotex", ClientSecret: "fixture", RedirectURL: "https://remotex.example.test/auth/callback/tinyauth"},
		{ID: "work-sso", Name: "Work SSO", Issuer: "https://work.example.test"},
	}
	got, err := loadOIDCProviders()
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("named OIDC providers do not match the environment: %v", err)
	}
}

func TestRejectLegacyOIDCVariables(t *testing.T) {
	t.Setenv("OIDC_ISSUER", "https://auth.example.test")
	if _, err := loadOIDCProviders(); err == nil || !strings.Contains(err.Error(), "OIDC_PROVIDERS_") {
		t.Fatalf("expected named OIDC configuration error, got %v", err)
	}
}

func TestRejectWhitespaceOnlyPassword(t *testing.T) {
	t.Setenv("AUTH_PASSWORD", " \t ")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "AUTH_PASSWORD") {
		t.Fatalf("expected invalid password configuration, got %v", err)
	}
}
