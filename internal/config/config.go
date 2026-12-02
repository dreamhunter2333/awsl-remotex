package config

import (
	"fmt"
	"os"
	"strconv"
	"time"
)

type Config struct {
	Address             string
	DatabasePath        string
	WebDirectory        string
	AuthUsername        string
	AuthPassword        string
	OIDCIssuer          string
	OIDCClientID        string
	OIDCClientSecret    string
	OIDCRedirectURL     string
	ProxyJWTEnabled     bool
	ProxyJWTHeader      string
	ProxyJWTIssuer      string
	ProxyJWTAudience    string
	ProxyJWTJWKSURL     string
	CredentialKey       string
	GuacamoleJSONSecret string
	GuacamoleUpstream   string
	GuacamolePublicPath string
	GuacdAddress        string
	SessionIdleTimeout  time.Duration
}

func Load() (Config, error) {
	idleTimeout, err := time.ParseDuration(value("SESSION_IDLE_TIMEOUT", "24h"))
	if err != nil || idleTimeout <= 0 {
		return Config{}, fmt.Errorf("SESSION_IDLE_TIMEOUT must be a positive duration")
	}
	proxyJWTEnabled, err := strconv.ParseBool(value("PROXY_JWT_AUTH_ENABLED", "false"))
	if err != nil {
		return Config{}, fmt.Errorf("PROXY_JWT_AUTH_ENABLED must be true or false")
	}
	return Config{
		Address:             value("ADDR", ":8080"),
		DatabasePath:        value("DATABASE_PATH", "data/awsl-remotex.db"),
		WebDirectory:        value("WEB_DIR", "web/dist"),
		AuthUsername:        value("AUTH_USERNAME", "admin"),
		AuthPassword:        os.Getenv("AUTH_PASSWORD"),
		OIDCIssuer:          os.Getenv("OIDC_ISSUER"),
		OIDCClientID:        os.Getenv("OIDC_CLIENT_ID"),
		OIDCClientSecret:    os.Getenv("OIDC_CLIENT_SECRET"),
		OIDCRedirectURL:     os.Getenv("OIDC_REDIRECT_URL"),
		ProxyJWTEnabled:     proxyJWTEnabled,
		ProxyJWTHeader:      os.Getenv("PROXY_JWT_AUTH_HEADER"),
		ProxyJWTIssuer:      os.Getenv("PROXY_JWT_AUTH_ISSUER"),
		ProxyJWTAudience:    os.Getenv("PROXY_JWT_AUTH_AUDIENCE"),
		ProxyJWTJWKSURL:     os.Getenv("PROXY_JWT_AUTH_JWKS_URL"),
		CredentialKey:       os.Getenv("CREDENTIAL_KEY"),
		GuacamoleJSONSecret: os.Getenv("GUACAMOLE_JSON_SECRET"),
		GuacamoleUpstream:   os.Getenv("GUACAMOLE_UPSTREAM"),
		GuacamolePublicPath: value("GUACAMOLE_PUBLIC_PATH", "/guacamole"),
		GuacdAddress:        value("GUACD_ADDRESS", "guacd:4822"),
		SessionIdleTimeout:  idleTimeout,
	}, nil
}

func value(name, fallback string) string {
	if result := os.Getenv(name); result != "" {
		return result
	}
	return fallback
}
