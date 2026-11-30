
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

admin.initializeApp();

const db = admin.firestore();

function requireAdmin(req) {
  if (!req.auth || req.auth.token.admin !== true) {
    throw new HttpsError(
      "permission-denied",
      "Administrator access required."
    );
  }
}

exports.adminApprovePayment = onCall(async (req) => {
  requireAdmin(req);

  const paymentId = req.data?.paymentId;

  if (typeof paymentId !== "string" || !paymentId) {
    throw new HttpsError("invalid-argument", "paymentId is required.");
  }

  const ref = db.collection("payments").doc(paymentId);
  const snap = await ref.get();

  if (!snap.exists) {
    throw new HttpsError("not-found", "Payment request not found.");
  }

  const p = snap.data();

  if (p.status !== "pending") {
    throw new HttpsError("failed-precondition", "Payment is not pending.");
  }

  const hours = {
    daily: 24,
    weekly: 168,
    monthly: 720
  }[p.package];

  if (!hours) {
    throw new HttpsError("invalid-argument", "Unknown package.");
  }

  const now = admin.firestore.Timestamp.now();

  const expiresAt = admin.firestore.Timestamp.fromMillis(
    now.toMillis() + hours * 60 * 60 * 1000
  );

  await db.runTransaction(async (tx) => {
    tx.update(ref, {
      status: "approved",
      approvedAt: now,
      approvedBy: req.auth.uid
    });

    tx.set(db.collection("subscriptions").doc(p.uid), {
      uid: p.uid,
      status: "active",
      package: p.package,
      startedAt: now,
      expiresAt,
      approvedPaymentId: paymentId
    });
  });

  return {
    ok: true,
    expiresAt: expiresAt.toDate().toISOString()
  };
});

exports.adminPublishPrediction = onCall(async (req) => {
  requireAdmin(req);

  const { type, category, match, selection } = req.data || {};

  if (
    !["free", "vip"].includes(type) ||
    !String(match || "").trim() ||
    !String(selection || "").trim()
  ) {
    throw new HttpsError(
      "invalid-argument",
      "Provide a valid type, match and selection."
    );
  }

  const ref = await db.collection("predictions").add({
    type,
    category: String(category || "General"),
    match: String(match).trim(),
    selection: String(selection).trim(),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    createdBy: req.auth.uid
  });

  return { id: ref.id };
});
