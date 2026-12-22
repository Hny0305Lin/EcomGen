import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const { unzipSync } = createRequire(new URL("../apps/web/package.json", import.meta.url))("fflate");
const sharp = createRequire(new URL("../apps/worker/package.json", import.meta.url))("sharp");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const calls = [];

/** 解析真实 multipart 请求，保留重复的 image 字段和实际次序。 */
export async function respondToSku(body, contentType, response) {
  const form = await new Response(body, { headers: { "content-type": contentType } }).formData();
  // FormData 编码将文本字段中的换行规范化为 CRLF。
  const prompt = form.get("prompt").replaceAll("\r\n", "\n");
  const code = /SKU code: ([^.]+)/.exec(prompt)[1];
  const bytes = await Promise.all(form.getAll("image").map(async (image) => Buffer.from(await image.arrayBuffer())));
  calls.push({ code, prompt, hashes: bytes.map(hash) });
  if (code === "UNKNOWN") {
    response.writeHead(502).end(JSON.stringify({ error: { message: "mock gateway lost the result" } }));
    return;
  }
  if (code === "PHONE-RED" && calls.filter((c) => c.code === code).length === 1) {
    response.writeHead(400).end(JSON.stringify({ error: { message: "mock SKU rejected" } }));
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ data: [{ b64_json: bytes[0].toString("base64") }] }));
}

/** 合成的彩色手机、服装和含其他商品的参考图只用于验证传输及映射。 */
export async function testSkuBatches({ base, providerId, requestJson, waitJob, fixtures }) {
  const api = (path, body) => requestJson(base + path, body ? "POST" : "GET", body);
  const phone = async (color, back = false) =>
    sharp(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="200"><rect x="40" y="10" width="80" height="180" rx="14" fill="' +
          color +
          '"/><circle cx="59" cy="30" r="10" fill="' +
          (back ? "black" : "grey") +
          '"/></svg>',
      ),
    )
      .png()
      .toBuffer();
  for (const category of ["PHONE", "APPAREL"]) {
    const mobile = category === "PHONE";
    const project = await api("/projects", {
      name: "SKU-" + category,
      category,
      reasoningModelId: "mock-reasoner",
      reasoningProviderId: providerId,
      imageProviderId: providerId,
      imageModelId: "mock-series-image",
      defaultMode: "CREATIVE",
      imageResolution: "1K",
      imageAspectRatio: "1:1",
    });
    const path = "/projects/" + project.id;
    const sources = mobile
      ? [await phone("blue"), await phone("blue", true), await phone("red"), fixtures[4]]
      : [fixtures[0], fixtures[1], fixtures[4], fixtures[3]];
    const assets = [];
    for (const [i, source] of sources.entries()) {
      const form = new FormData();
      form.append("role", i !== 3 ? "PRODUCT_TRUTH" : mobile ? "STYLE_REFERENCE" : "LAYOUT_REFERENCE");
      form.append("file", new Blob([source], { type: "image/png" }), "sku-" + i + ".png");
      const result = await fetch(base + path + "/assets", { method: "POST", body: form });
      assert.equal(result.status, 200);
      assets.push(await result.json());
    }
    const codes = mobile ? ["PHONE-BLUE", "PHONE-RED"] : ["LACE-GREEN", "TOP-RED"];
    const { batch, warnings } = await api(path + "/sku-batches", {
      category,
      sceneDescription: "sku-fixture: warm studio, no lettering",
      sceneReferenceAssetIds: [assets[3].id],
      composition: mobile ? "PRESERVE_COMPOSITION" : "RECOMPOSE_SCENE",
      ...(mobile ? { previewSkuCode: codes[0] } : {}),
      skus: codes.map((skuCode, i) => ({
        skuCode,
        name: mobile ? "手机" : "上衣",
        variant: skuCode.split("-")[1],
        assetIds: i ? [assets[2].id] : [assets[1].id, assets[0].id],
      })),
    });
    assert.deepEqual(warnings, []);
    assert.equal(batch.status, "PRECHECKED");
    const route = "/sku-batches/" + batch.id;
    const plan = { action: mobile ? "PREVIEW" : "DIRECT", authorizeCharges: true, imageCount: mobile ? 1 : 2 };
    const { jobs } = await api(route + "/confirm", plan);
    assert.deepEqual(
      (await api(route + "/confirm", plan)).jobs.map((j) => j.id),
      jobs.map((j) => j.id),
    );
    for (const job of jobs) assert.equal((await waitJob(base, job.id)).status, "SUCCEEDED");
    const retry = (i, previousJobId) =>
      api(route + "/skus/" + batch.skus[i].id + "/retry", { previousJobId, authorizeCharges: true });
    if (mobile) {
      const refreshed = (await api(path + "/sku-batches")).items[0];
      assert.equal(refreshed.status, "AWAITING_CONFIRMATION");
      assert.equal(refreshed.previewConfirmed, false);
      assert.equal(refreshed.skus[1].jobId, null);
      assert.equal(calls.length, 1);
      const rest = await api(route + "/confirm", {
        action: "REMAINING",
        previewJobId: jobs[0].id,
        authorizeCharges: true,
        imageCount: 1,
      });
      assert.equal(rest.jobs.length, 1);
      assert.equal((await waitJob(base, rest.jobs[0].id)).status, "FAILED");
      assert.equal((await api(route)).status, "PARTIAL");
      const { job } = await retry(1, rest.jobs[0].id);
      assert.equal((await retry(1, rest.jobs[0].id)).job.id, job.id);
      assert.equal((await waitJob(base, job.id)).status, "SUCCEEDED");
      assert.equal((await api(route)).skus[0].jobId, jobs[0].id);
      const remake = await retry(0, jobs[0].id);
      assert.equal((await waitJob(base, remake.job.id)).status, "SUCCEEDED");
    }
    const final = await api(route);
    assert.equal(final.status, "SUCCEEDED");
    const detail = await api(path);
    assert.equal(detail.items.length, 0);
    assert.equal(detail.outputs.length, mobile ? 3 : 2);
    const outputs = final.skus.map((sku) => detail.outputs.find((out) => out.jobId === sku.jobId));
    for (const out of detail.outputs) {
      const snap = out.generationSnapshot;
      const i = codes.indexOf(snap.skuCode);
      assert.notEqual(i, -1);
      assert.equal(snap.skuId, batch.skus[i].id);
      assert.equal(snap.skuBatchId, batch.id);
      assert.equal(snap.skuScene.category, category);
      const expected = (i ? [2, 3] : [1, 0, 3]).map((n) => hash(sources[n]));
      const sent = calls.filter((c) => c.code === codes[i]);
      assert.equal(sent.length, mobile ? 2 : 1);
      for (const call of sent) {
        assert.deepEqual(call.hashes, expected);
        assert.equal(snap.compiledPrompt, call.prompt);
      }
      assert.deepEqual(
        snap.inputAssets.map((a) => a.hash),
        expected,
      );
      assert.match(snap.compiledPrompt, mobile ? /STYLE REFERENCE ONLY/ : /LAYOUT REFERENCE ONLY/);
      assert.match(snap.compiledPrompt, mobile ? /camera and lens layout/ : /straps, lace/);
      assert.match(snap.compiledPrompt, mobile ? /Preserve the first product/ : /Only adults/);
      if (mobile) {
        assert.match(snap.compiledPrompt, /保持「手机」商品主体完全不变/);
        assert.match(snap.compiledPrompt, /Edit only the surroundings/);
      } else {
        assert.doesNotMatch(snap.compiledPrompt, /只更换背景/);
        assert.match(snap.compiledPrompt, /Repose only where supported/);
      }
      const file = await fetch(base + "/files/outputs/" + out.id);
      assert.equal(file.status, 200);
      assert.equal(hash(Buffer.from(await file.arrayBuffer())), out.hash);
    }
    const bundle = await api(path + "/export-jobs", { outputIds: outputs.map((o) => o.id) });
    assert.equal((await waitJob(base, bundle.job.id)).status, "SUCCEEDED");
    const archive = unzipSync(
      new Uint8Array(await (await fetch(base + "/files/exports/" + bundle.export.id)).arrayBuffer()),
    );
    const manifest = JSON.parse(Buffer.from(archive["manifest.json"]).toString());
    assert.equal(manifest.storyboard.length, 2);
    for (const [i, entry] of manifest.storyboard.entries()) {
      assert.ok(entry.fileName.includes(codes[i]));
      assert.equal(entry.outputId, outputs[i].id);
      assert.equal(entry.generationSnapshot.skuId, batch.skus[i].id);
      assert.equal(entry.prompt, outputs[i].generationSnapshot.compiledPrompt);
      assert.equal(hash(archive[entry.fileName]), outputs[i].hash);
    }
    if (mobile) {
      const uncertain = await api(path + "/sku-batches", {
        category,
        sceneDescription: "sku-fixture: timeout",
        skus: [{ skuCode: "UNKNOWN", name: "Phone", assetIds: [assets[0].id] }],
      });
      const target = "/sku-batches/" + uncertain.batch.id;
      const direct = { action: "DIRECT", authorizeCharges: true, imageCount: 1 };
      const first = (await api(target + "/confirm", direct)).jobs[0];
      const error = await waitJob(base, first.id);
      assert.equal(error.status, "FAILED");
      assert.equal(error.retryable, false);
      assert.equal((await api(target + "/confirm", direct)).jobs[0].id, first.id);
      const failed = (await api(target)).skus[0];
      assert.match(failed.error, /结果未知/);
      const response = await fetch(base + target + "/skus/" + failed.id + "/retry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ authorizeCharges: true, previousJobId: first.id }),
      });
      assert.equal(response.status, 409);
      assert.equal(calls.filter((c) => c.code === "UNKNOWN").length, 1);
      console.log("Mock SKU passed unknown charge lock: 1 POST, retry blocked");
    }
    console.log("Mock SKU passed", category, final.status, detail.outputs.length, "outputs, 2 ZIP entries verified");
  }
}
