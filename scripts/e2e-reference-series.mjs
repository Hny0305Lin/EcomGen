import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { defaultSeriesShotIds } from "../packages/contracts/dist/index.js";

const require = createRequire(new URL("../apps/worker/package.json", import.meta.url));
const sharp = require("sharp");
const fullPrompt = "同一件商品、同一成人模特，生成半身／正背面／全身／微距／两处细节说明／结构标注／买家自拍风／手机上身风／杂志封面和使用场景，详情使用中性浅灰背景";

export async function mockSeriesImages() {
  const background = '<rect width="600" height="760" fill="#efefef"/>';
  const garment = '<path d="M 246,240 L 246,132 Q 262,122 275,141 L 279,233 Q 300,249 322,234 L 327,141 Q 342,121 357,132 L 359,240 Q 369,272 405,295 L 368,551 Q 305,581 231,551 L 199,295 Q 228,279 246,240 Z" fill="#264537" stroke="#172e24" stroke-width="4"/>';
  const seam = '<path d="M 224,351 Q 301,368 383,351 M 229,534 Q 301,555 372,534" stroke="#91ac97" fill="none" stroke-dasharray="3 3" stroke-width="2.5"/>';
  const front = garment + seam + '<rect x="291" y="519" width="20" height="7" rx="2" fill="#d8dbad"/>';
  const back = garment + seam + '<path d="M 237,286 Q 301,339 373,285 L 369,299 Q 301,358 231,299 Z" fill="#efefef"/><rect x="288" y="328" width="24" height="13" rx="2" fill="#98a99e"/>';
  const detail = '<rect x="60" y="46" width="480" height="668" rx="18" fill="#264537"/><path d="M 62,213 Q 282,423 538,213 M 62,536 Q 282,623 538,541" fill="none" stroke="#91ac97" stroke-width="8" stroke-dasharray="5 4"/><rect x="404" y="561" width="78" height="20" rx="2" fill="#d8dbad"/>';
  const adult = '<ellipse cx="300" cy="101" rx="50" ry="61" fill="#bd9377"/><path d="M 284,145 H 315 L 353,177 Q 415,199 427,286 L 463,489 Q 453,513 438,504 L 387,340 L 381,569 L 369,695 L 328,695 L 301,569 L 278,695 L 229,695 L 211,555 L 212,337 L 164,511 Q 144,521 136,494 L 175,280 Q 188,191 251,177 Z" fill="#bd9377"/>';
  const style = '<circle cx="340" cy="339" r="221" fill="#cedde7"/><path d="M 120,260 L 220,167 L 262,201 H 348 L 390,167 L 490,260 L 445,313 L 412,283 V 566 H 198 V 283 L 161,313 Z" fill="#993c49"/>';
  return Promise.all([front, back, detail, adult + front, style, '<circle cx="180" cy="250" r="99" fill="#eed9c5"/>', '<rect x="79" y="299" width="429" height="90" fill="#776da3"/>', '<path d="M 0,550 L 600,130 V 760 H 0 Z" fill="#b5a27c"/>', adult].map((picture) =>
    sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="760">' + background + picture + '</svg>')).png().toBuffer()));
}

export function mockSeriesPlan(body) {
  const messages = body.messages.flatMap((message) => typeof message.content === "string" ? [message.content] : (message.content ?? []).map((part) => part.text));
  const request = messages.find((message) => message?.startsWith("Plan this reference series."));
  if (!request) return undefined;
  const { choices, instruction, sources } = JSON.parse(request.slice(request.indexOf("\n") + 1));
  const selected = instruction.includes("只生成商品正面") ? choices.filter(({ id }) => id === "front") : choices;
  return { style: "Neutral gray fixture", background: "#F1F1F1", conflict: sources.some(({ name }) => name.includes("alternate")), modelIdentity: "成年女性，面部比例自然且略有不对称，保留真实皮肤纹理与细微肤色变化。", shots: selected.map(({ id, ratio }) => ({
    id, ratio, prompt: "Neutral gray, preserve the same SKU. series-fixture:" + (instruction.includes("模拟失败") && id === "phone" ? "rejected" : id),
  })) };
}

export async function testReferenceSeries({ base, providerId, fixtures, requestJson, waitFor, waitJob, seriesCalls, interruptedRequests, restartWorker }) {
  const path = (name) => base + name;
  const api = (name, method = "GET", body) => requestJson(path(name), method, body);
  const create = (name, model = "mock-series-image") => api("/projects", "POST", {
    name, category: "女装 / 成人内衣", productDescription: "仅用于流程测试的深绿色合成样例",
    verifiedFacts: [], prohibitedClaims: ["抗菌"],
    reasoningProviderId: providerId, reasoningModelId: "mock-reasoner", imageProviderId: providerId, imageModelId: model,
    defaultMode: "PIXEL_PROTECTED", imageResolution: "1K", imageAspectRatio: "AUTO",
  });
  const names = ["front.png", "back.png", "detail.png", "try-on.png", "alternate-style.png", "reference-2.png", "reference-3.png", "reference-4.png", "adult-model.png"];
  const upload = async (project, fixture, role) => {
    const form = new FormData();
    form.append("role", ["FRONT", "BACK", "DETAIL", "TRY_ON"].includes(role) ? "PRODUCT_TRUTH" : "STYLE_REFERENCE");
    form.append("file", new Blob([fixtures[fixture]], { type: "image/png" }), names[fixture]);
    const response = await fetch(path("/projects/" + project.id + "/assets"), { method: "POST", body: form });
    assert.ok(response.ok, await response.clone().text());
    return { assetId: (await response.json()).id, role };
  };
  const evidence = (assetId) => [{ assetId, label: "领口包边", x: .30, y: .388 }, { assetId, label: "下摆走线", x: .65, y: .756 }];
  const submit = (project, sources, annotations, options = {}) => api("/projects/" + project.id + "/planning-jobs", "POST", {
    userInstruction: options.instruction ?? fullPrompt,
    referenceSeries: { sources, evidence: annotations, family: "APPAREL", genericModel: false, autoGenerate: options.auto ?? true, shotIds: options.shots ?? defaultSeriesShotIds("APPAREL") },
  });
  const read = (project) => api("/projects/" + project.id);
  const settled = async (project, batch, expectedJobs) => {
    const done = await waitJob(base, batch.id);
    assert.equal(done.status, "SUCCEEDED", JSON.stringify(done.error));
    let detail, jobs, shots, outputs;
    await waitFor(async () => {
      detail = await read(project);
      shots = detail.items.filter((entry) => entry.series?.planJobId === batch.id);
      jobs = detail.jobs.filter((job) => shots.some((shot) => shot.id === job.storyboardItemId));
      outputs = detail.outputs.filter((output) => output.generationBatchId === batch.id);
      return jobs.length === expectedJobs && jobs.every((job) => ["SUCCEEDED", "FAILED", "CANCELLED"].includes(job.status));
    }, 30_000, "series children");
    return { detail, jobs, shots, outputs };
  };
  const createShots = (project, batch, ids, revision) => api("/projects/" + project.id + "/generation-jobs", "POST", { storyboardItemIds: ids, generationBatchId: batch.id, revision });
  const download = async (relative) => {
    const response = await fetch(path(relative));
    assert.ok(response.ok);
    return Buffer.from(await response.arrayBuffer());
  };
  const project = await create("参考系列 mock · 成人内衣");
  const sources = await Promise.all(["FRONT", "BACK", "DETAIL", "TRY_ON", "STYLE"].map((role, index) => upload(project, index, role)));
  const annotations = evidence(sources[2].assetId);
  const [plan, duplicate] = await Promise.all([submit(project, sources, annotations), submit(project, sources, annotations)]);
  assert.equal(plan.id, duplicate.id);
  const first = await settled(project, plan, 13);
  assert.deepEqual(defaultSeriesShotIds("APPAREL"), ["half", "front", "back", "full", "macro", "detail-1", "detail-2", "structure", "selfie", "face-obscured", "phone", "cover", "lifestyle"]);
  assert.deepEqual(first.shots.map((entry) => entry.series.shotId), defaultSeriesShotIds("APPAREL"));
  assert.equal(first.detail.storyboard ?? null, null, "regular storyboard remains independent");
  assert.equal(first.outputs.length, 13);
  assert.ok(first.shots.every((item) => item.series.execution === "GENERATE"));
  assert.ok(first.outputs.every((output) => output.generationSnapshot.providerId === providerId));
  assert.ok(first.shots.every((item) => seriesCalls.some(({ marker }) => marker === item.series.shotId)));
  const byShot = (id, state = first) => state.shots.find((item) => item.series.shotId === id);
  const firstOutput = (id) => first.outputs.find((output) => output.storyboardItemId === byShot(id).id);
  assert.deepEqual(byShot("front").series.inputs, [sources[0], sources[1], sources[2]]);
  assert.deepEqual(byShot("back").series.inputs, [sources[1], sources[0], sources[2]]);
  assert.equal(byShot("front").series.execution, "GENERATE");
  assert.equal(byShot("back").series.execution, "GENERATE");
  assert.equal(firstOutput("front").generationSnapshot.providerId, providerId);
  assert.equal(firstOutput("back").generationSnapshot.providerId, providerId);
  assert.equal(firstOutput("front").generationSnapshot.series.execution, "GENERATE");
  assert.equal(firstOutput("back").generationSnapshot.series.execution, "GENERATE");
  assert.equal(byShot("half").series.inputs[0].assetId, sources[0].assetId);
  assert.equal(byShot("half").series.inputs[1].assetId, sources[3].assetId);
  assert.match(byShot("half").riskFlags.join(" "), /参考款式冲突/);
  assert.ok(seriesCalls.find(({ marker }) => marker === "front"));
  assert.ok(seriesCalls.find(({ marker }) => marker === "back"));
  assert.ok(seriesCalls.find(({ marker }) => marker === "macro"));
  assert.match(firstOutput("half").generationSnapshot.compiledPrompt, /Image 2: same-SKU try-on and authorized adult model identity/);
  assert.ok(Object.keys(firstOutput("half").generationSnapshot.assetHashes).length >= 3);
  assert.equal(firstOutput("half").width * 4, firstOutput("half").height * 3);
  assert.equal(firstOutput("full").width * 3, firstOutput("full").height * 2);
  assert.equal(firstOutput("structure").generationSnapshot.series.annotations.length, 2);
  assert.ok(firstOutput("structure").generationSnapshot.compiledPrompt.includes("领口包边"));
  assert.ok(firstOutput("lifestyle").generationSnapshot.providerId);
  assert.ok(firstOutput("front").generationSnapshot.assetHashes[byShot("front").series.sourceId]);

  const redo = async (marker) => {
    const item = byShot("phone");
    await api("/storyboard-items/" + item.id, "PATCH", { promptInstruction: "Preserve the actual product. series-fixture:" + marker });
    const batch = await createShots(project, plan, [item.id], "retry");
    return waitJob(base, batch.jobs[0].id);
  };
  const failure = await redo("rejected");
  assert.equal(failure.status, "FAILED");
  assert.equal((await read(project)).outputs.length, 13);
  assert.equal((await redo("phone-new")).status, "SUCCEEDED");
  const withRedo = await read(project);
  assert.equal(withRedo.outputs.length, 14);
  assert.ok(withRedo.outputs.some((output) => output.id === firstOutput("phone").id && output.generationSnapshot.compiledPrompt.includes("series-fixture:phone")));
  const unknown = await redo("unknown");
  assert.equal(unknown.status, "FAILED");
  assert.equal(unknown.retryable, false);
  assert.match(unknown.error.message, /结果未知/);
  assert.equal((await read(project)).outputs.length, 14);
  const retryUnknown = await fetch(path("/jobs/" + unknown.id + "/retry"), { method: "POST" });
  assert.equal(retryUnknown.status, 409);

  const selfie = byShot("selfie");
  await api("/storyboard-items/" + selfie.id, "PATCH", { promptInstruction: "Preserve the actual product. series-fixture:gateway" });
  const gateway = await createShots(project, plan, [selfie.id], "retry");
  const gatewayFailure = await waitJob(base, gateway.jobs[0].id);
  assert.equal(gatewayFailure.status, "FAILED");
  assert.equal(gatewayFailure.retryable, false);
  assert.equal(seriesCalls.filter(({ marker }) => marker === "gateway").length, 1);

  const structure = byShot("structure");
  const changedAnnotations = annotations.map((entry, index) => index === 0 ? { ...entry, label: "领口走线" } : entry);
  await api("/storyboard-items/" + structure.id, "PATCH", { seriesAnnotations: changedAnnotations });
  const corrected = await createShots(project, plan, [structure.id], "retry");
  assert.equal((await waitJob(base, corrected.jobs[0].id)).status, "SUCCEEDED");
  const newStructure = (await read(project)).outputs.find((output) => output.jobId === corrected.jobs[0].id);
  assert.deepEqual(newStructure.generationSnapshot.series.annotations, changedAnnotations);
  assert.match(seriesCalls.filter(({ marker }) => marker === "structure").at(-1).prompt, /领口走线/);

  const exportBundle = async (ids, config) => {
    const exported = await api("/projects/" + project.id + "/export-jobs", "POST", { outputIds: ids, ...config });
    const job = await waitJob(base, exported.job.id);
    assert.equal(job.status, "SUCCEEDED", JSON.stringify(job.error));
    return download("/files/exports/" + exported.export.id);
  };
  const ids = first.shots.map((shot) => first.outputs.find((output) => output.storyboardItemId === shot.id).id);
  const zip = await exportBundle(ids);
  const sourceIds = ["front", "back", "macro", "detail-1", "structure", "lifestyle"].map((id) => firstOutput(id).id);
  const ordered = [sourceIds[1], sourceIds[0], ...sourceIds.slice(2)];
  const long = await exportBundle(ordered, { longImage: { targetWidth: 750, sliceHeight: 1100 } });
  assert.match(long.toString("latin1"), /long-image\//);
  assert.ok(long.includes(Buffer.from("切片")));

  const limited = await create("参考系列 mock · 女装缺背面", "mock-image");
  const few = await Promise.all([[0, "FRONT"], [3, "TRY_ON"], [4, "STYLE"]].map(([id, role]) => upload(limited, id, role)));
  const partial = await submit(limited, few, [], { shots: ["half", "front", "back", "macro", "detail-1", "detail-2"] });
  const blocked = await settled(limited, partial, 1);
  assert.equal(blocked.outputs.length, 1);
  assert.match(byShot("half", blocked).series.blocked, /模型只接收一张图/);
  assert.match(byShot("back", blocked).series.blocked, /同款背面/);
  assert.match(byShot("macro", blocked).series.blocked, /材质/);
  assert.match(byShot("detail-1", blocked).series.blocked, /一个/);
  assert.match(byShot("detail-2", blocked).series.blocked, /另一个/);
  assert.deepEqual(byShot("front", blocked).series.inputs, [few[0]]);
  assert.doesNotMatch(blocked.outputs[0].generationSnapshot.compiledPrompt, /alternate|抗菌/);

  const additional = await Promise.all([5, 6, 7].map((id) => upload(project, id, "STYLE")));
  const six = [sources[0], sources[4], ...additional];
  six.push(await upload(project, 8, "MODEL"));
  const fiveRefs = await submit(project, six, [], { shots: ["half"] });
  const routed = await settled(project, fiveRefs, 1);
  assert.equal(routed.shots[0].series.inputs.length, 5);
  assert.equal(routed.shots[0].series.inputs[1].role, "MODEL");
  assert.match(routed.shots[0].riskFlags.join(" "), /超出本镜参考图容量/);
  assert.deepEqual(seriesCalls.filter(({ marker }) => marker === "half").at(-1).images, [0, 8, 4, 5, 6]);

  const draft = await submit(project, sources, [], { auto: false, instruction: "只生成商品正面，背景浅灰" });
  const planned = await settled(project, draft, 0);
  assert.deepEqual(planned.shots.map((item) => [item.series.shotId, item.status]), [["front", "DRAFT"]]);
  await api("/projects/" + project.id + "/storyboard/confirm", "POST", { version: planned.shots[0].storyboardVersion, generationBatchId: draft.id });
  await createShots(project, draft, [planned.shots[0].id]);
  assert.equal((await settled(project, draft, 1)).outputs.length, 1);

  const half = byShot("half");
  await api("/storyboard-items/" + half.id, "PATCH", { promptInstruction: "series-fixture:interrupted" });
  const inFlight = await createShots(project, plan, [half.id], "retry");
  await waitFor(() => interruptedRequests() === 1, 15_000, "mock Provider receives in-flight series shot");
  const back = byShot("back");
  const queued = await createShots(project, plan, [back.id], "retry");
  assert.equal((await api("/jobs/" + queued.jobs[0].id)).status, "QUEUED");
  await restartWorker();
  const interrupted = await waitJob(base, inFlight.jobs[0].id);
  assert.equal(interrupted.status, "FAILED");
  assert.equal(interrupted.retryable, false);
  assert.match(interrupted.error.message, /结果未知/);
  assert.equal((await waitJob(base, queued.jobs[0].id)).status, "SUCCEEDED");
  const afterRestart = await read(project);
  assert.equal(interruptedRequests(), 1);
  assert.deepEqual(afterRestart.outputs.filter((output) => output.storyboardItemId === half.id).map((output) => output.id), [firstOutput("half").id]);
  assert.ok(first.outputs.every((output) => afterRestart.outputs.some(({ id }) => id === output.id)));

  const directory = process.env.ECOMGEN_SERIES_EVIDENCE_DIR;
  if (directory) {
    await mkdir(directory, { recursive: true });
    await Promise.all([writeFile(join(directory, "mock-series.zip"), zip), writeFile(join(directory, "mock-detail.zip"), long),
      ...fixtures.slice(0, 5).map((image, index) => writeFile(join(directory, names[index]), image))]);
    await writeFile(join(directory, "mock-api-evidence.json"), JSON.stringify({
      projectId: project.id, batchId: plan.id, sourceOrder: ordered, firstOutputs: first.outputs, firstShots: first.shots,
      blocked: blocked.shots, fiveReferences: routed.shots, unknownCharge: unknown, redoOutputs: withRedo.outputs.filter((output) => output.storyboardItemId === byShot("phone").id),
      providerCalls: seriesCalls, gatewayFailure, newStructure,
      workerRestart: { interrupted, queuedJob: queued.jobs[0].id, resumedOutput: afterRestart.outputs.find((output) => output.jobId === queued.jobs[0].id)?.id, providerCalls: interruptedRequests() },
    }, null, 2));
  }
  const freshResponse = await fetch(path("/projects/" + project.id + "/planning-jobs"), {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": "intentional-series-run-2" },
    body: JSON.stringify({
      userInstruction: fullPrompt,
      referenceSeries: { sources, evidence: annotations, family: "APPAREL", genericModel: false, autoGenerate: true, shotIds: defaultSeriesShotIds("APPAREL") },
    }),
  });
  const freshText = await freshResponse.text();
  assert.ok(freshResponse.ok, freshText);
  const freshPlan = JSON.parse(freshText);
  assert.notEqual(freshPlan.id, plan.id, "a new idempotency key starts a new intentional series run");
  const fresh = await settled(project, freshPlan, 13);
  assert.equal(fresh.outputs.length, 13);
  const socialPlan = await api("/projects/" + project.id + "/planning-jobs", "POST", {
    userInstruction: "镜前穿搭图文",
    referenceSeries: {
      sources: [sources[0], { ...sources[4], role: "COPY" }], evidence: [], family: "APPAREL", genericModel: false,
      autoGenerate: true, shotIds: ["front", "cover", "lifestyle"],
      socialCard: { system: "EDITORIAL", theme: "CHALK", pageCount: 3, photoDirection: "MIRROR", coverStyle: "WARM", coverTitle: "衣橱日记" },
    },
  });
  const social = await settled(project, socialPlan, 3);
  assert.equal(social.outputs.length, 3);
  assert.deepEqual(social.shots.map((item) => item.series.shotId), ["front", "cover", "lifestyle"]);
  for (const item of social.shots) {
    assert.equal(item.imageAspectRatio, "3:4");
    assert.deepEqual(item.series.inputs.map((entry) => entry.assetId), [sources[0].assetId]);
    assert.doesNotMatch(item.compiledPrompt ?? "", /copy reference|文案截图|只用于文案/iu);
    assert.ok(seriesCalls.some(({ marker }) => marker === item.series.shotId));
  }
  const socialOutputs = social.shots.map((item) => social.outputs.find((output) => output.storyboardItemId === item.id));
  for (const output of socialOutputs) {
    assert.ok(output?.storagePath.endsWith(".png"), "new series outputs have a usable PNG extension");
    const image = await download("/files/outputs/" + output.id);
    const metadata = await sharp(image).metadata();
    assert.deepEqual([metadata.format, metadata.width, metadata.height], ["png", 1080, 1440]);
  }
  const socialCoverCall = seriesCalls.findLast(({ marker }) => marker === "cover");
  assert.match(socialCoverCall.prompt, /镜前穿搭|outfit mirror photo/i);
  assert.match(socialCoverCall.prompt, /暖棕|warm brown/i);
  const socialCoverImage = await download("/files/outputs/" + socialOutputs[1].id);
  assert.deepEqual(await sharp(socialCoverImage).extract({ left: 10, top: 10, width: 1, height: 1 }).removeAlpha().raw().toBuffer(), Buffer.from([80, 49, 40]));
  const socialZip = await exportBundle(socialOutputs.map((output) => output.id));
  const central = socialZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  assert.notEqual(central, -1, "ZIP has a central directory");
  const entries = [];
  for (let offset = central; socialZip.readUInt32LE(offset) === 0x02014b50;) {
    const method = socialZip.readUInt16LE(offset + 10);
    const compressedSize = socialZip.readUInt32LE(offset + 20);
    const nameLength = socialZip.readUInt16LE(offset + 28);
    const extraLength = socialZip.readUInt16LE(offset + 30);
    const commentLength = socialZip.readUInt16LE(offset + 32);
    const localOffset = socialZip.readUInt32LE(offset + 42);
    const name = socialZip.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    entries.push({ name, localOffset, method, compressedSize });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  const imageEntries = entries.filter(({ name }) => name.endsWith(".png")).sort((a, b) => a.localOffset - b.localOffset);
  assert.deepEqual(imageEntries.map(({ name }) => name), ["01_hero-image.png", "02_magazine-editorial.png", "03_lifestyle-scene.png"].map((prefix) => "参考系列 mock · 成人内衣_" + prefix));
  for (const { name, method, compressedSize, localOffset } of imageEntries) {
    const nameLength = socialZip.readUInt16LE(localOffset + 26);
    const extraLength = socialZip.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + nameLength + extraLength;
    const compressed = socialZip.subarray(dataStart, dataStart + compressedSize);
    const png = method === 8 ? inflateRawSync(compressed) : compressed;
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", name + " contains a PNG image");
  }
  for (const [index, item] of social.shots.entries()) {
    const type = item.assetType.replace(/^.*::/, "");
    const name = "_" + String(index + 1).padStart(2, "0") + "_" + type + ".png";
    assert.ok(socialZip.includes(Buffer.from(name)), "social pages export in outline order with the .png extension");
  }
  if (directory) await writeFile(join(directory, "mock-xhs.zip"), socialZip);
  console.log("Reference series mock E2E passed: 13 provider-generated shots, intentional repeat run, duplicate submit, isolated redo/history, unknown-charge lock, 3-source gaps, 5-reference routing, draft confirmation, ordered ZIP/long image/slices, worker restart, social 3:4 PNG pages and ordered ZIP export");
}
