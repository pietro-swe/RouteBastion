-- Atomically rotates a refresh token. Keys are computed inside the script so a
-- concurrent replay cannot slip between a read and a write.
-- ARGV: [oldHash, newHash, idleTtl, nowMs] -> ["ok"|"reuse"|"expired"|"invalid", adminId?]
local familyId = redis.call('GET', 'authrt:' .. ARGV[1])
if not familyId then return {'invalid'} end
local sessKey = 'authsess:' .. familyId
local sessRaw = redis.call('GET', sessKey)
if not sessRaw then return {'invalid'} end
local sess = cjson.decode(sessRaw)
if sess.currentHash ~= ARGV[1] then
  redis.call('DEL', sessKey)
  redis.call('SREM', 'authadmin:' .. sess.adminId, familyId)
  return {'reuse', sess.adminId}
end
if tonumber(ARGV[4]) > tonumber(sess.absoluteExpiresAt) then
  redis.call('DEL', sessKey)
  redis.call('SREM', 'authadmin:' .. sess.adminId, familyId)
  return {'expired'}
end
redis.call('SET', 'authrt:' .. ARGV[2], familyId, 'EX', ARGV[3])
sess.currentHash = ARGV[2]
redis.call('SET', sessKey, cjson.encode(sess), 'EX', ARGV[3])
return {'ok', sess.adminId}
