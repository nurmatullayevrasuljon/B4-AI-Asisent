// Mijoz suhbat holati uchun vaqtinchalik (RAM) saqlash.
// 4-bosqichda shu interfeys (get/set/delete) doimiy bazaga almashtiriladi.

function createMemoryStore() {
  const map = new Map();
  return {
    async get(key) {
      return map.has(key) ? structuredClone(map.get(key)) : null;
    },
    async set(key, value) {
      map.set(key, structuredClone(value));
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

module.exports = { createMemoryStore };
