import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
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
  const code = prompt.includes("sku-fixture: recolor") ? "RECOLOR" : /SKU code: ([^.]+)/.exec(prompt)[1];
  const bytes = await Promise.all(form.getAll("image").map(async (image) => Buffer.from(await image.arrayBuffer())));
  calls.push({ code, prompt, hashes: bytes.map(hash), size: form.get("size"), mask: form.has("mask") });
  if (prompt.includes("Edit only the selected part")) {
    bytes[0] = await sharp({ create: { width: 160, height: 200, channels: 4, background: "green" } })
      .png()
      .toBuffer();
  }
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
      const buffer = Buffer.from(await file.arrayBuffer());
      assert.equal(hash(buffer), out.hash);
      const meta = await sharp(buffer).metadata();
      assert.equal(meta.width, meta.height);
      assert.equal(meta.width, out.width);
      assert.equal(meta.height, out.height);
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
      const old = detail.outputs.find((o) => o.jobId === jobs[0].id);
      const template = {
        action: "TEMPLATE",
        requestId: randomUUID(),
        imageCount: 1,
        authorizeCharges: true,
        templateOutputId: old.id,
        expectedAspectRatio: "1:1",
      };
      await requestJson(base + path, "PATCH", { imageAspectRatio: "3:4" });
      const stale = await fetch(base + route + "/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(template),
      });
      assert.equal(stale.status, 409);
      template.expectedAspectRatio = "3:4";
      const run = await api(route + "/confirm", template);
      assert.equal(run.jobs.length, 1);
      const duplicate = await api(route + "/confirm", template);
      assert.equal(run.jobs[0].id, duplicate.jobs[0].id);
      assert.equal(run.jobs[0].storyboardItemId, batch.skus[1].id);
      const completed = await waitJob(base, run.jobs[0].id);
      assert.equal(completed.status, "SUCCEEDED", JSON.stringify(completed.error));
      const targetOutput = (await api(path)).outputs.find((o) => o.jobId === completed.id);
      assert.equal(targetOutput.generationSnapshot.skuSource.outputId, old.id);
      assert.equal(targetOutput.generationSnapshot.skuProcessing.protection, "CUTOUT");
      assert.equal(targetOutput.generationSnapshot.inputAssets[0].hash, assets[2].hash);
      assert.equal(targetOutput.width * 4, targetOutput.height * 3);
      assert.equal((await api(route)).skus[0].jobId, final.skus[0].jobId);
      const targetFile = Buffer.from(await (await fetch(base + "/files/outputs/" + targetOutput.id)).arrayBuffer());
      const actual = await sharp(targetFile).metadata();
      assert.equal(actual.width * 4, actual.height * 3);
      assert.equal(calls.at(-1).size, "1024x1536");
      const patch = async (x, y, w, h) =>
        sharp(
          Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="200"><rect x="' +
              x +
              '" y="' +
              y +
              '" width="' +
              w +
              '" height="' +
              h +
              '" fill="white"/></svg>',
          ),
        )
          .png()
          .toBuffer();
      const form = new FormData();
      const parameters = {
        sourceKind: "ASSET",
        sourceId: assets[0].id,
        sourceSkuId: batch.skus[0].id,
        previousJobId: targetOutput.jobId,
        requestId: randomUUID(),
        message: "把这些灯泡改成绿色",
        authorizeCharges: "true",
        expectedAspectRatio: "3:4",
      };
      for (const [key, value] of Object.entries(parameters)) form.set(key, value);
      const send = () => fetch(base + route + "/skus/" + batch.skus[1].id + "/edit", { method: "POST", body: form });
      assert.equal((await send()).status, 400);
      form.append("editMask", new Blob([await patch(50, 50, 60, 60)], { type: "image/png" }), "selection.png");
      form.append("protectMask", new Blob([await patch(70, 70, 10, 10)], { type: "image/png" }), "protected.png");
      const result = await send();
      const parsed = await result.json();
      assert.equal(result.status, 202, JSON.stringify(parsed));
      assert.equal((await (await send()).json()).job.id, parsed.job.id);
      const edited = await waitJob(base, parsed.job.id);
      assert.equal(edited.status, "SUCCEEDED", JSON.stringify(edited.error));
      const latest = await api(path);
      assert.equal(latest.outputs.length, 5);
      const edit = latest.outputs.find((o) => o.jobId === edited.id);
      assert.equal(edit.generationSnapshot.skuSource.assetId, assets[0].id);
      assert.equal(edit.generationSnapshot.skuProcessing.protection, "MASK_LOCKED");
      assert.equal(calls.at(-1).mask, true);
      assert.match(calls.at(-1).prompt, /emitted light and halos/);
      const image = Buffer.from(await (await fetch(base + "/files/outputs/" + edit.id)).arrayBuffer());
      const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width * 4, info.height * 3);
      const raw = await sharp(sources[0]).ensureAlpha().raw().toBuffer();
      const left = Math.floor((info.width - 160) / 2),
        top = Math.floor((info.height - 200) / 2);
      for (let y = 0; y < 200; y++)
        for (let x = 0; x < 160; x++) {
          const offset = ((top + y) * info.width + left + x) * 4;
          const inMask = x >= 50 && x < 110 && y >= 50 && y < 110 && !(x >= 70 && x < 80 && y >= 70 && y < 80);
          if (inMask) assert.equal(data[offset + 1], 128);
          else assert.equal(data.readUInt32LE(offset), raw.readUInt32LE((y * 160 + x) * 4));
        }
      console.log("SKU 1:1, 3:4, history template, replay, masked pixels and protection verified");
      // 先单独编辑一行，再补齐其余款，最后用最初的成品派生两款。
      const mixed = (
        await api(path + "/sku-batches", {
          category,
          sceneDescription: "sku-fixture: warm studio",
          skus: [0, 1, 2].map((i) => ({ skuCode: "PHONE-MIX-" + i, name: "手机", assetIds: [assets[i].id] })),
        })
      ).batch;
      const mixedPath = "/sku-batches/" + mixed.id;
      const firstForm = new FormData();
      for (const [key, value] of Object.entries({
        ...parameters,
        sourceSkuId: mixed.skus[0].id,
        requestId: randomUUID(),
      })) {
        if (key !== "previousJobId") firstForm.set(key, value);
      }
      firstForm.set("editMask", form.get("editMask"));
      const firstResponse = await fetch(base + mixedPath + "/skus/" + mixed.skus[0].id + "/edit", {
        method: "POST",
        body: firstForm,
      });
      const firstEdit = await firstResponse.json();
      assert.equal(firstResponse.status, 202, JSON.stringify(firstEdit));
      assert.equal((await waitJob(base, firstEdit.job.id)).status, "SUCCEEDED");
      const remaining = await api(mixedPath + "/confirm", {
        action: "DIRECT",
        authorizeCharges: true,
        expectedAspectRatio: "3:4",
        imageCount: 2,
      });
      assert.deepEqual(
        remaining.jobs.map((j) => j.storyboardItemId),
        mixed.skus.slice(1).map((row) => row.id),
      );
      for (const j of remaining.jobs) assert.equal((await waitJob(base, j.id)).status, "SUCCEEDED");
      const anchor = (await api(path)).outputs.find((out) => out.jobId === firstEdit.job.id);
      const fanout = await api(mixedPath + "/confirm", {
        ...template,
        templateOutputId: anchor.id,
        imageCount: 2,
        requestId: randomUUID(),
      });
      assert.deepEqual(
        fanout.jobs.map((j) => j.storyboardItemId),
        mixed.skus.slice(1).map((row) => row.id),
      );
      for (const j of fanout.jobs) assert.equal((await waitJob(base, j.id)).status, "SUCCEEDED");
      const derived = (await api(path)).outputs.filter(
        (out) => out.generationSnapshot.skuSource?.outputId === anchor.id,
      );
      assert.equal(derived.length, 2);
      assert.equal(new Set(derived.map((o) => o.generationSnapshot.skuSource.runId)).size, 1);
      const versionForm = new FormData();
      const versionParameters = {
        ...parameters,
        sourceKind: "OUTPUT",
        sourceSkuId: mixed.skus[0].id,
        sourceId: anchor.id,
        requestId: randomUUID(),
        previousJobId: fanout.jobs[0].id,
      };
      for (const [key, value] of Object.entries(versionParameters)) versionForm.set(key, value);
      const versionMask = await sharp(await patch(50, 50, 60, 60))
        .resize(anchor.width, anchor.height, { fit: "fill" })
        .png()
        .toBuffer();
      versionForm.set("editMask", new Blob([versionMask], { type: "image/png" }), "version.png");
      const versionResponse = await fetch(base + mixedPath + "/skus/" + mixed.skus[1].id + "/edit", {
        method: "POST",
        body: versionForm,
      });
      const versionEdit = await versionResponse.json();
      assert.equal(versionResponse.status, 202, JSON.stringify(versionEdit));
      assert.equal((await waitJob(base, versionEdit.job.id)).status, "SUCCEEDED");
      const editedVersion = (await api(path)).outputs.find((out) => out.jobId === versionEdit.job.id);
      assert.equal(editedVersion.generationSnapshot.skuSource.outputId, anchor.id);
      assert.equal(editedVersion.generationSnapshot.skuId, mixed.skus[1].id);
      console.log("SKU mixed submissions, multiple targets and edit from version verified");
      const classify = await api(path + "/copywriting-jobs", {
        target: "SKU_CLASSIFY", regenerationKey: randomUUID(),
        skuRows: [{ name: "", variant: "" }], skuImages: [{ rowIndex: 0, assetIds: [assets[0].id] }],
      });
      assert.equal((await waitJob(base, classify.id)).status, "SUCCEEDED");
      const [identified] = JSON.parse((await api("/copywriting-jobs/" + classify.id + "/result")).content).rows;
      assert.equal(identified.originalColor, "蓝色");
      const { batch: colors } = await api(path + "/sku-batches", {
        category: identified.category, composition: "RECOLOR", originalColor: identified.originalColor, sceneDescription: "",
        skus: ["白色", "雾霾蓝"].map((variant) => ({ name: identified.productType, variant, assetIds: [assets[0].id] })),
      });
      assert.equal(colors.estimatedCost.imageCount, 2);
      assert.equal(calls.filter((c) => c.code === "RECOLOR").length, 0);
      const colorPrompts = colors.skus.map((row) => ({ skuId: row.id, prompt: "sku-fixture: recolor\n只将机身改为" + row.variant + "，保留镜头原色。" }));
      const confirmColors = () => api("/sku-batches/" + colors.id + "/confirm", {
        action: "DIRECT", imageCount: 2, authorizeCharges: true, colorPrompts: [...colorPrompts].reverse(),
      });
      const colorRun = await confirmColors();
      assert.deepEqual((await confirmColors()).jobs.map((j) => j.id), colorRun.jobs.map((j) => j.id));
      for (const job of colorRun.jobs) assert.equal((await waitJob(base, job.id)).status, "SUCCEEDED");
      const results = (await api(path)).outputs.filter((out) => out.generationSnapshot.skuBatchId === colors.id);
      assert.equal(results.length, 2);
      const sent = calls.filter((c) => c.code === "RECOLOR");
      assert.equal(sent.length, 2);
      for (const { skuId, prompt } of colorPrompts) {
        assert.equal(results.find((out) => out.generationSnapshot.skuId === skuId).generationSnapshot.compiledPrompt, prompt);
        assert.deepEqual(sent.find((call) => call.prompt === prompt).hashes, [hash(sources[0])]);
      }
      console.log("SKU recolor verified: original color, two edited prompts, same source, no duplicate requests");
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
