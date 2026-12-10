const { test, before, after, beforeEach, describe } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { setup, teardown, clearDb, makeAccount } = require("./helpers");

let app;
let admin;

const base = "/api/admin/pages/terms";
const add = (body) => request(app).post(`${base}/sections`).set(admin.auth).send(body);
const headings = (res) => res.body.data.page.sections.map((s) => s.heading);

describe("legal pages with sections", () => {
  before(async () => {
    app = await setup();
  });

  after(teardown);

  beforeEach(async () => {
    await clearDb();
    admin = await makeAccount("admin");
  });

  test("sections are added at the end or at a position, edited, deleted", async () => {
    let r = await add({ heading: "Your account", body: "Keep your password safe." });
    assert.equal(r.status, 201);
    r = await add({ heading: "Payments", body: "Prepaid plans." });
    r = await add({ heading: "Introduction", body: "Welcome.", position: 0 });
    assert.deepEqual(headings(r), ["Introduction", "Your account", "Payments"]);

    const pay = r.body.data.page.sections[2].id;
    r = await request(app).patch(`${base}/sections/${pay}`).set(admin.auth).send({ body: "Prepaid, no auto-renewal." });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.page.sections[2].body, "Prepaid, no auto-renewal.");
    assert.equal(r.body.data.page.sections[2].heading, "Payments");

    const intro = r.body.data.page.sections[0].id;
    r = await request(app).delete(`${base}/sections/${intro}`).set(admin.auth);
    assert.deepEqual(headings(r), ["Your account", "Payments"]);

    const pub = await request(app).get("/api/pages/terms");
    assert.equal(pub.status, 200);
    assert.deepEqual(pub.body.data.sections.map((s) => s.heading), ["Your account", "Payments"]);
    assert.equal(pub.body.data.sections[0].id, undefined, "public view hides internal ids");
  });

  test("reorder needs every section exactly once", async () => {
    await add({ heading: "A", body: "a" });
    await add({ heading: "B", body: "b" });
    const r0 = await add({ heading: "C", body: "c" });
    const [a, b, c] = r0.body.data.page.sections.map((s) => s.id);

    let r = await request(app).put(`${base}/sections-order`).set(admin.auth).send({ ids: [c, a, b] });
    assert.equal(r.status, 200);
    assert.deepEqual(headings(r), ["C", "A", "B"]);

    for (const ids of [[c, a], [c, a, a], [c, a, b, "0123456789abcdef01234567"]]) {
      r = await request(app).put(`${base}/sections-order`).set(admin.auth).send({ ids });
      assert.equal(r.status, 409, JSON.stringify(ids));
    }
    const pub = await request(app).get("/api/pages/terms");
    assert.deepEqual(pub.body.data.sections.map((s) => s.heading), ["C", "A", "B"]);
  });

  test("validation: empty heading/body, unknown fields, bad ids, other pages", async () => {
    assert.equal((await add({ heading: " ", body: "x" })).status, 400);
    assert.equal((await add({ heading: "x", body: "" })).status, 400);
    assert.equal((await add({ heading: "x", body: "y", html: "<b>" })).status, 400);
    assert.equal((await add({ heading: "x".repeat(201), body: "y" })).status, 400);
    assert.equal((await request(app).patch(`${base}/sections/not-an-id`).set(admin.auth).send({ body: "x" })).status, 400);
    assert.equal((await request(app).patch(`${base}/sections/0123456789abcdef01234567`).set(admin.auth).send({ body: "x" })).status, 404);
    assert.equal((await request(app).post("/api/admin/pages/about/sections").set(admin.auth).send({ heading: "x", body: "y" })).status, 400);
  });

  test("users and visitors cannot change pages", async () => {
    const user = await makeAccount("user");
    assert.equal((await request(app).post(`${base}/sections`).set(user.auth).send({ heading: "x", body: "y" })).status, 401);
    assert.equal((await request(app).post(`${base}/sections`).send({ heading: "x", body: "y" })).status, 401);
  });

  test("{{tokens}} are filled from settings; empty ones are shown as gaps", async () => {
    await request(app).put(base).set(admin.auth).send({ title: "Terms of Service", content: "Operated by {{businessName}}." });
    await add({ heading: "Governing law", body: "Courts at {{jurisdiction}}. Refunds within {{refundWindowDays}} days. {{unknown}} stays." });

    let pub = await request(app).get("/api/pages/terms");
    assert.equal(pub.body.data.content, "Operated by [business name].");

    const r = await request(app).patch("/api/admin/settings").set(admin.auth).send({ businessName: "Acme Tech", jurisdiction: "Pune, Maharashtra", refundWindowDays: 10 });
    assert.equal(r.status, 200);

    pub = await request(app).get("/api/pages/terms");
    assert.equal(pub.body.data.content, "Operated by Acme Tech.");
    assert.equal(pub.body.data.sections[0].body, "Courts at Pune, Maharashtra. Refunds within 10 days. {{unknown}} stays.");

    const adm = await request(app).get("/api/admin/pages").set(admin.auth);
    assert.equal(adm.body.data.pages[0].content, "Operated by {{businessName}}.", "admin edits the raw text");
    assert.equal(adm.body.data.tokens.find((t) => t.key === "businessName").value, "Acme Tech");
  });

  test("section changes are audited", async () => {
    const r = await add({ heading: "Audit me", body: "x" });
    await request(app).delete(`${base}/sections/${r.body.data.page.sections[0].id}`).set(admin.auth);
    const logs = await request(app).get("/api/admin/audit-logs?action=page.").set(admin.auth);
    const actions = logs.body.data.items.map((l) => l.action);
    assert.ok(actions.includes("page.section_add") && actions.includes("page.section_delete"));
  });
});
