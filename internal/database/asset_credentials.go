package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/dreamhunter2333/awsl-remotex/internal/assets"
	"github.com/dreamhunter2333/awsl-remotex/internal/credential"
)

const selectStoredCredential = `SELECT protocol, host, port, username, credential_type, credential FROM assets WHERE id = ?`

type storedCredential struct {
	protocol, host, username, kind string
	port                           int
	encrypted                      []byte
}

func readStoredCredential(row scanner) (storedCredential, error) {
	var stored storedCredential
	err := row.Scan(&stored.protocol, &stored.host, &stored.port, &stored.username, &stored.kind, &stored.encrypted)
	if errors.Is(err, sql.ErrNoRows) {
		return storedCredential{}, assets.ErrNotFound
	}
	if err != nil {
		return storedCredential{}, fmt.Errorf("read stored credential: %w", err)
	}
	return stored, nil
}

func (store *Store) decryptCredential(encrypted []byte) (credential.Value, error) {
	if len(encrypted) == 0 {
		return credential.Value{}, nil
	}
	if store.vault == nil {
		return credential.Value{}, errors.New("credential vault is not configured")
	}
	return store.vault.Decrypt(encrypted)
}

func (stored storedCredential) matches(input assets.Input) bool {
	return stored.protocol == input.Protocol && stored.host == input.Host && stored.port == input.Port &&
		stored.username == input.Username && stored.kind == input.CredentialType && len(stored.encrypted) > 0
}

func (store *Store) prepareCredential(input assets.Input, existing storedCredential) ([]byte, error) {
	if input.CredentialType == "prompt" {
		return nil, nil
	}
	if existing.matches(input) && input.Password == "" && input.PrivateKey == "" && input.Passphrase == "" {
		return existing.encrypted, nil
	}
	if store.vault == nil {
		return nil, errors.New("CREDENTIAL_KEY is required to save credentials")
	}
	value, err := store.resolveCredential(input, existing)
	if err != nil {
		return nil, err
	}
	return store.vault.Encrypt(value)
}

func (store *Store) ResolveCredential(ctx context.Context, id string, input assets.Input) (credential.Value, error) {
	if id == "" {
		return store.resolveCredential(input, storedCredential{})
	}
	stored, err := readStoredCredential(store.db.QueryRowContext(ctx, selectStoredCredential, id))
	if err != nil {
		return credential.Value{}, err
	}
	return store.resolveCredential(input, stored)
}

func (store *Store) resolveCredential(input assets.Input, stored storedCredential) (credential.Value, error) {
	switch {
	case input.CredentialType == "prompt":
		return credential.Value{}, nil
	case input.CredentialType == "password" && input.Password != "":
		return credential.Value{Password: input.Password}, nil
	case input.CredentialType == "private-key" && input.PrivateKey != "":
		return credential.Value{PrivateKey: input.PrivateKey, Passphrase: input.Passphrase}, nil
	}
	if stored.kind != input.CredentialType || len(stored.encrypted) == 0 {
		if input.CredentialType == "password" {
			return credential.Value{}, assets.InputError("password is required")
		}
		return credential.Value{}, assets.InputError("private key is required")
	}
	if !stored.matches(input) {
		return credential.Value{}, assets.InputError("enter new credentials when changing the connection target or username")
	}
	value, err := store.decryptCredential(stored.encrypted)
	if err != nil {
		return credential.Value{}, err
	}
	if input.CredentialType == "private-key" && input.Passphrase != "" {
		value.Passphrase = input.Passphrase
	}
	return value, nil
}
