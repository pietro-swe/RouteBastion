// Package auth validates RouteBastion API keys against admin-api, the
// single owner of API keys, and exposes the validated caller's identity.
package auth

import "regexp"

var apiKeyPattern = regexp.MustCompile(`^rb_[A-Za-z0-9_-]{43}$`)

// IsWellFormed reports whether token matches the RouteBastion API key
// format (rb_ + 43 url-safe base64 chars), with no trimming: surrounding
// whitespace fails the match.
func IsWellFormed(token string) bool {
	return apiKeyPattern.MatchString(token)
}
