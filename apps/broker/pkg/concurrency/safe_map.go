package concurrency

import (
	"sync"
)

type SafeMap[K comparable, V any] struct {
	m  map[K]V
	mu sync.RWMutex
}

func NewSafeMap[K comparable, V any]() *SafeMap[K, V] {
	return &SafeMap[K, V]{m: make(map[K]V)}
}

func (s *SafeMap[K, V]) Set(key K, value V) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.m[key] = value
}

func (s *SafeMap[K, V]) Get(key K) (V, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	val, ok := s.m[key]
	return val, ok
}

func (s *SafeMap[K, V]) Snapshot() []V {
	s.mu.RLock()
	defer s.mu.RUnlock()
	items := []V{}
	for _, value := range s.m {
		items = append(items, value)
	}
	return items
}

// Values returns a snapshot of every value currently in the map.
// The returned slice is owned by the caller and safe to mutate.
func (s *SafeMap[K, V]) Values() []V {
	s.mu.RLock()
	defer s.mu.RUnlock()

	values := make([]V, 0, len(s.m))
	for _, value := range s.m {
		values = append(values, value)
	}
	return values
}
