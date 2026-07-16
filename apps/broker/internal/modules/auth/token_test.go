package auth

import (
	"strings"
	"testing"
)

func TestIsWellFormed(t *testing.T) {
	valid := "rb_" + strings.Repeat("A", 41) + "-_"

	tests := []struct {
		name  string
		token string
		want  bool
	}{
		{"valid token", valid, true},
		{"empty string", "", false},
		{"wrong prefix", "rc_" + strings.Repeat("A", 43), false},
		{"missing prefix entirely", strings.Repeat("A", 43), false},
		{"too short by one char", "rb_" + strings.Repeat("A", 42), false},
		{"too long by one char", "rb_" + strings.Repeat("A", 44), false},
		{"illegal char plus", "rb_" + strings.Repeat("A", 42) + "+", false},
		{"illegal char slash", "rb_" + strings.Repeat("A", 42) + "/", false},
		{"illegal char equals", "rb_" + strings.Repeat("A", 42) + "=", false},
		{"leading whitespace", " " + valid, false},
		{"trailing whitespace", valid + " ", false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := IsWellFormed(tt.token)
			if got != tt.want {
				t.Errorf("IsWellFormed(%q) = %v, want %v", tt.token, got, tt.want)
			}
		})
	}
}
