package handler

import (
	"sync"
	"time"
)

// relayModelsCacheTTL 决定模型目录在内存里复用多久。
// 价格与分组变动不频繁；手动「拉取模型」会带 refresh 参数跳过缓存。
const relayModelsCacheTTL = 5 * time.Minute

type relayModelsCacheEntry struct {
	key       string
	fetchedAt time.Time
	payload   map[string]any
}

type relayModelsCache struct {
	mu      sync.Mutex
	entry   relayModelsCacheEntry
	nowFunc func() time.Time
}

var cachedRelayModels = &relayModelsCache{nowFunc: time.Now}

func (c *relayModelsCache) now() time.Time {
	if c.nowFunc != nil {
		return c.nowFunc()
	}
	return time.Now()
}

func (c *relayModelsCache) get(key string, force bool) map[string]any {
	c.mu.Lock()
	defer c.mu.Unlock()
	if force || c.entry.key != key || c.entry.payload == nil {
		return nil
	}
	if c.now().Sub(c.entry.fetchedAt) > relayModelsCacheTTL {
		return nil
	}
	return c.entry.payload
}

func (c *relayModelsCache) put(key string, payload map[string]any) {
	if payload == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entry = relayModelsCacheEntry{key: key, fetchedAt: c.now(), payload: payload}
}

func (c *relayModelsCache) reset() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entry = relayModelsCacheEntry{}
}