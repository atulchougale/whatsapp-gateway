const WaAuthKey = require("../models/WaAuthKey");
const logger = require("../config/logger");
const { encrypt, decrypt } = require("../utils/crypto");
const baileys = require("./baileys");

/*
 Baileys auth state stored in MongoDB, every value AES-256-GCM encrypted.
 Writes for one session are applied strictly in order (a key set and then
 deleted must not end up set). clearAuthState() first stops the session's
 writer and waits for pending writes, so nothing is written back after a
 login has been deleted (e.g. a wrong-number scan).
*/
const writers = new Map(); // sessionId -> { closed, queue }

async function useMongoAuthState(sessionId) {
  const key = String(sessionId);
  const previous = writers.get(key);
  if (previous) previous.closed = true;

  const writer = { closed: false, queue: Promise.resolve() };
  writers.set(key, writer);

  const { initAuthCreds, BufferJSON, proto } = baileys.getLib();

  const pack = (value) => encrypt(JSON.stringify(value, BufferJSON.replacer));
  const unpack = (text) => JSON.parse(decrypt(text), BufferJSON.reviver);

  const credsDoc = await WaAuthKey.findOne({ sessionId, type: "creds", keyId: "creds" }).lean();
  const creds = credsDoc ? unpack(credsDoc.valueEnc) : initAuthCreds();

  const enqueue = (task) => {
    writer.queue = writer.queue
      .then(() => (writer.closed ? undefined : task()))
      .catch((err) => {
        logger.error({ err: err.message, sessionId: key }, "WhatsApp key write failed");
      });
    return writer.queue;
  };

  const keys = {
    get: async (type, ids) => {
      const docs = await WaAuthKey.find({ sessionId, type, keyId: { $in: ids } }).lean();
      const out = {};

      for (const doc of docs) {
        let value = unpack(doc.valueEnc);
        if (type === "app-state-sync-key" && value) {
          value = proto.Message.AppStateSyncKeyData.fromObject(value);
        }
        out[doc.keyId] = value;
      }

      return out;
    },

    set: async (data) => {
      const ops = [];

      for (const type of Object.keys(data)) {
        for (const keyId of Object.keys(data[type])) {
          const value = data[type][keyId];
          const filter = { sessionId, type, keyId };

          ops.push(
            value
              ? { updateOne: { filter, update: { $set: { valueEnc: pack(value) } }, upsert: true } }
              : { deleteOne: { filter } },
          );
        }
      }

      if (ops.length) {
        await enqueue(() => WaAuthKey.bulkWrite(ops, { ordered: true }));
      }
    },
  };

  const saveCreds = () =>
    enqueue(() =>
      WaAuthKey.updateOne(
        { sessionId, type: "creds", keyId: "creds" },
        { $set: { valueEnc: pack(creds) } },
        { upsert: true },
      ),
    );

  return { state: { creds, keys }, saveCreds };
}

async function clearAuthState(sessionId) {
  const key = String(sessionId);
  const writer = writers.get(key);

  if (writer) {
    writer.closed = true;
    await writer.queue;
    writers.delete(key);
  }

  await WaAuthKey.deleteMany({ sessionId });
}

async function hasPairedCreds(sessionId) {
  const doc = await WaAuthKey.findOne({ sessionId, type: "creds", keyId: "creds" }).lean();
  if (!doc) return false;

  try {
    const { BufferJSON } = baileys.getLib();
    return !!JSON.parse(decrypt(doc.valueEnc), BufferJSON.reviver)?.me?.id;
  } catch {
    return false;
  }
}

module.exports = { useMongoAuthState, clearAuthState, hasPairedCreds };
