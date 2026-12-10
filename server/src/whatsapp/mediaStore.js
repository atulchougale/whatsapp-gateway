const mongoose = require("mongoose");
const { encryptBuffer, decryptBuffer } = require("../utils/crypto");

/*
 Queued media in GridFS ("media" bucket), AES-256-GCM encrypted. Deleted
 as soon as the message is finished.
*/
function bucket() {
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: "media" });
}

function save(buffer, metadata) {
  return new Promise((resolve, reject) => {
    const up = bucket().openUploadStream("media", { metadata });
    up.on("error", reject).on("finish", () => resolve(up.id));
    up.end(encryptBuffer(buffer));
  });
}

function load(id) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    bucket()
      .openDownloadStream(id)
      .on("data", (c) => chunks.push(c))
      .on("error", reject)
      .on("end", () => {
        try {
          resolve(decryptBuffer(Buffer.concat(chunks)));
        } catch (err) {
          reject(err);
        }
      });
  });
}

async function remove(id) {
  if (!id) return;
  try {
    await bucket().delete(id);
  } catch {
    /* already gone */
  }
}

module.exports = { save, load, remove };
