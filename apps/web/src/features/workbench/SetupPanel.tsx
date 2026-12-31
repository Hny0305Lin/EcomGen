import { App, AutoComplete, Button, Input, Popover, Select, Switch, Tooltip } from "antd";
import { ChevronDown, Globe2, History, Images, Languages, Layers3, MapPin, Package, SlidersHorizontal, Sparkles, Store, Type, WandSparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useSuiteSummaries } from "../../api/hooks/useSuites";
import { loadSuiteShots, saveSuiteShots } from "../../lib/suiteSelection";

import type { Job, ProjectDetail, PromptLanguage, TargetMarket, UpdateProjectInput } from "../../api/adapters/projectDetail";
import { useApplyPlanningConfigSnapshot, usePlanningConfigSnapshots } from "../../api/hooks/usePlanningConfigSnapshots";
import { useProjectImagesPending } from "../../api/hooks/useAssets";
import { useCreatePlanningJob } from "../../api/hooks/usePlanning";
import { useCopywritingResult, useCreateCopywritingJob, type CopywritingTarget } from "../../api/hooks/useCopywriting";
import { useJob, useRetryJob } from "../../api/hooks/useJobs";
import { useHealth } from "../../api/hooks/useHealth";
import { useProviders } from "../../api/hooks/useProviders";
import { useUpdateProject } from "../../api/hooks/useProjects";
import { useTemplates } from "../../api/hooks/useTemplates";
import { useUserTemplates } from "../../api/hooks/useUserTemplates";
import { errorText } from "../../lib/errorText";
import { saveFixedShotIds } from "../../lib/fixedShotSelection";
import { formatDateTime } from "../../lib/format";
import { COPY_LANGUAGE_AUTOCOMPLETE_OPTIONS, copyLanguageLabel, copyLanguageOptionMatches, resolveCopyLanguage } from "../../lib/copyLanguage";
import { loadImageTypes, saveImageTypes } from "../../lib/imageTypes";
import { jobErrorText } from "../../lib/jobError";
import { modelOptions } from "../../lib/modelOptions";
import { randomUuid } from "../../lib/randomUuid";
import { isActiveJob } from "../../lib/planJob";
import { PLATFORM_LABEL, RESOLUTION_LABEL } from "../../lib/roles";
import { ASPECT_SELECT_OPTIONS, renderAspectOption } from "./aspectOptions";
import { SuitePickerDialog } from "./SuitePickerDialog";
import { SuitePromptEditor } from "./SuitePromptEditor";
import { UserTemplateManager } from "./UserTemplateManager";
import { DEFAULT_TARGET_IMAGE_COUNT, DRESS_FORM_RECIPE_ID, MARKET_GUIDANCE, MAX_TARGET_IMAGE_COUNT, MAX_PROJECT_IMAGE_ASSETS, MAX_PRODUCT_IMAGE_ASSETS, planningShotLimit, isStyleReference, projectImageCapacity, MIN_DRESS_FORM_EXTENDED_LIMIT, MIN_DRESS_FORM_SHOTS, MIN_TARGET_IMAGE_COUNT, TARGET_MARKETS } from "@ecomgen/contracts";
import { ECOMMERCE_SKILL_RECIPES, IMAGE_INFERENCE_RECIPE_ID, REFERENCE_STYLE_RECIPE_ID, minimumRecipeShots } from "@ecomgen/ecom-skill";
import styles from "./workbench.module.css";

function toLines(value: string[] | null | undefined): string {
  return (value ?? []).join("\n");
}

/** Provider 引用可空（删除后置空）：null 时返回空串让下拉回到占位状态，而不是显示 "null::null"。 */
function modelKey(providerId: string | null, modelId: string | null): string {
  return providerId && modelId ? `${providerId}::${modelId}` : "";
}

function splitLines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

const MARKET_OPTIONS = TARGET_MARKETS.map((value) => ({ value, label: MARKET_GUIDANCE[value].name }));

type ProductType = "GENERAL" | "APPAREL";

const PRODUCT_TYPE_OPTIONS: Array<{ value: ProductType; label: string; hint: string }> = [
  { value: "GENERAL", label: "通用类", hint: "商品主图、卖点信息图、细节特写、款式与使用场景" },
  { value: "APPAREL", label: "服饰类", hint: "平铺上身、模特展示、鞋包真人穿戴" },
];

const APPAREL_ONLY_RECIPE_IDS = new Set([
  DRESS_FORM_RECIPE_ID,
  "flat-lay",
  "wear-everything",
  "clothing-detail",
]);
const APPAREL_RECIPE_IDS = new Set([
  ...APPAREL_ONLY_RECIPE_IDS,
  "fission-pattern",
  "item-detail",
  "item-selling-point",
]);

const APPAREL_TEMPLATE_IDS = new Set([
  "flat-lay",
  "model-showcase",
  "try-on-virtual",
  "ghost-mannequin",
  "multi-angle-grid",
  "magazine-editorial",
  "sports-campaign",
]);

const GENERAL_TEMPLATE_IDS = new Set([
  "hero-image",
  "lifestyle-scene",
  "detail-macro",
  "poster-banner",
  "social-media",
  "ugc-style",
  "before-after",
  "packaging",
  "infographic",
  "creative-concept",
  "size-spec",
  "multi-product",
  "livestream",
  "exploded-view",
  "seasonal-campaign",
  "luxury-atmospherics",
  "device-mockup",
  "storefront",
]);

function initialProductType({ id, category }: ProjectDetail): ProductType {
  try {
    const choice = sessionStorage.getItem("ecomgen.productType." + id);
    if (choice === "GENERAL" || choice === "APPAREL") return choice;
  } catch { /* 浏览器未开放会话存储时使用项目分类。 */ }
  return /服装|服饰|女装|男装|童装|鞋|箱包|包袋|内衣|外套|裤|裙|帽|珠宝|首饰|配饰/.test(category ?? "")
    ? "APPAREL"
    : "GENERAL";
}

function recipeMatchesProductType(id: string, productType: ProductType): boolean {
  return productType === "APPAREL" ? APPAREL_RECIPE_IDS.has(id) : !APPAREL_ONLY_RECIPE_IDS.has(id);
}

function templateMatchesProductType(id: string, productType: ProductType): boolean {
  // 自定义模板没有可靠的品类元数据，保留在两个分类中，避免切换后找不到用户自己的模板。
  if (id.startsWith("custom-")) return true;
  return (productType === "APPAREL" ? APPAREL_TEMPLATE_IDS : GENERAL_TEMPLATE_IDS).has(id);
}

function marketLanguage(market: TargetMarket | undefined) {
  return market ? MARKET_GUIDANCE[market].defaultCopyLanguage : "";
}

// 快照弹层与面板卡片同为 bg-2，叠放时区分度不足；用 bg-3 + 描边抬升一级，保持 1px 边框不扩缩布局
const snapshotPopoverStyle: CSSProperties = {
  background: "var(--bg-3)",
  border: "1px solid var(--line-2)",
};

export function SetupPanel({
  onRatioChange,
  detail,
  selectedFixedShotIds,
  onFixedShotIdsChange,
  planJob: job,
  onPlanSubmitted,
}: {
  detail: ProjectDetail;
  onRatioChange?: (value: ProjectDetail["imageAspectRatio"]) => void;
  selectedFixedShotIds?: string[];
  onFixedShotIdsChange?: Dispatch<SetStateAction<string[]>>;
  planJob: Job | undefined;
  onPlanSubmitted: (job: Job) => void;
}) {
  const fixedShotIds = selectedFixedShotIds ?? [];
  const setFixedShotIds = onFixedShotIdsChange ?? (() => undefined);
  const { notification } = App.useApp();
  const updateProject = useUpdateProject(detail.id);
  const providers = useProviders();
  const health = useHealth();
  const templates = useTemplates();
  const userTemplatesQuery = useUserTemplates();
  const userTemplates = userTemplatesQuery.data ?? [];
  const createPlan = useCreatePlanningJob(detail.id);
  const planningSnapshots = usePlanningConfigSnapshots(detail.id);
  const applyPlanningSnapshot = useApplyPlanningConfigSnapshot(detail.id);
  const createCopywriting = useCreateCopywritingJob(detail.id);
  const retryJob = useRetryJob(detail.id);
  const catalog = templates.data ?? [];
  const stored = useMemo(() => loadImageTypes(detail.id), [detail.id]);
  const storedSuiteShots = useMemo(() => loadSuiteShots(detail.id), [detail.id]);
  const [name, setName] = useState(detail.name);
  const [description, setDescription] = useState(detail.productDescription ?? "");
  const [facts, setFacts] = useState(toLines(detail.verifiedFacts));
  const [claims, setClaims] = useState(toLines(detail.prohibitedClaims));
  const [selectionMode, setSelectionMode] = useState<"AI" | "MANUAL" | "SUITE">(storedSuiteShots.length ? "SUITE" : "AI");
  const [productType, setProductType] = useState<ProductType>(() => initialProductType(detail));
  const visibleCatalog = useMemo(
    () => catalog.filter((template) => templateMatchesProductType(template.id, productType)),
    [catalog, productType],
  );
  const visibleRecipes = useMemo(
    () => ECOMMERCE_SKILL_RECIPES.filter((recipe) =>
      recipe.workflows.includes("PLAN")
      && recipe.id !== IMAGE_INFERENCE_RECIPE_ID && recipe.id !== REFERENCE_STYLE_RECIPE_ID && recipeMatchesProductType(recipe.id, productType),
    ),
    [productType],
  );
  const [targetImageCount, setTargetImageCount] = useState(DEFAULT_TARGET_IMAGE_COUNT);
  const [selected, setSelected] = useState<string[]>(stored);
  const [selectedSuiteShots, setSelectedSuiteShots] = useState<string[]>(storedSuiteShots);
  useEffect(() => {
    saveSuiteShots(detail.id, selectionMode === "SUITE" ? selectedSuiteShots : []);
  }, [detail.id, selectionMode, selectedSuiteShots]);
  const [selectedSkillRecipes, setSelectedSkillRecipes] = useState<string[]>([]);
  const { products: productCount, total: imageCount } = projectImageCapacity(detail.assets);
  const referenceCount = detail.assets.filter((asset) => isStyleReference(asset) && asset.purpose !== "SKU" && asset.mimeType.startsWith("image/")).length;
  const activeSelectedSkillRecipes = useMemo(
    () => selectedSkillRecipes.filter((id) => visibleRecipes.some((recipe) => recipe.id === id)),
    [visibleRecipes, selectedSkillRecipes],
  );
  const dressFormSelected = selectionMode !== "SUITE" && activeSelectedSkillRecipes.includes(DRESS_FORM_RECIPE_ID);
  // 默认将配方保底张数以外的名额都交给看图推理，手动调整后保留指定张数。
  const [inferenceChoice, setInferenceChoice] = useState<"ALL" | number | null>(null);
  const inferFromImages = selectionMode === "AI" && !fixedShotIds.length && inferenceChoice !== null;
  const recipeMinimum = minimumRecipeShots(activeSelectedSkillRecipes);
  const referenceStyleCount = inferFromImages ? referenceCount : 0;
  const minInference = inferFromImages ? Math.max(1, referenceStyleCount) : 0;
  const minPlanningCount = Math.max(MIN_TARGET_IMAGE_COUNT, recipeMinimum + minInference);
  const planningCount = Math.max(Math.min(targetImageCount, MAX_TARGET_IMAGE_COUNT), minPlanningCount);
  const inferenceLimit = planningCount - recipeMinimum;
  const totalInferenceCount = inferFromImages ? Math.max(minInference, Math.min(inferenceLimit, inferenceChoice === "ALL" ? inferenceLimit : inferenceChoice)) : 0;
  const inferenceCount = totalInferenceCount - referenceStyleCount;
  const remainingCount = planningCount - totalInferenceCount;
  const allocationSummary = [
    `共 ${planningCount} 张`,
    referenceStyleCount ? `参考图风格 ${referenceStyleCount} 张` : null,
    !referenceStyleCount && !remainingCount ? "全部自动推理" : `自动推理 ${inferenceCount} 张`,
    remainingCount ? `${activeSelectedSkillRecipes.length ? "所选配方" : "常规规划"} ${remainingCount} 张` : null,
  ].filter(Boolean).join("，");
  const overImageLimit = productCount > MAX_PRODUCT_IMAGE_ASSETS || imageCount > MAX_PROJECT_IMAGE_ASSETS;
  const dressFormOnly = dressFormSelected && activeSelectedSkillRecipes.length === 1 && !inferFromImages;
  const [dressFormAdultProps, setDressFormAdultProps] = useState(false);
  const canSelectAdultProps = selectionMode === "AI" && dressFormOnly && planningCount >= MIN_DRESS_FORM_EXTENDED_LIMIT;
  const [suitePickerOpen, setSuitePickerOpen] = useState(false);
  const [editingSuite, setEditingSuite] = useState<string>();
  const [instruction, setInstruction] = useState("");
  const [managerOpen, setManagerOpen] = useState(false);
  const [activeCopywritingJob, setActiveCopywritingJob] = useState<{ id: string; target: CopywritingTarget } | undefined>(undefined);
  const effectiveLanguage = detail.copyLanguage ?? marketLanguage(detail.targetMarket);
  const [copyLanguage, setCopyLanguage] = useState(copyLanguageLabel(effectiveLanguage));
  const [savedCopyLanguage, setSavedCopyLanguage] = useState(effectiveLanguage);
  const [promptLanguage, setPromptLanguage] = useState<PromptLanguage>(detail.promptLanguage);
  const [platformTarget, setPlatformTarget] = useState(detail.platformTargets[0]);
  const [targetMarket, setTargetMarket] = useState(detail.targetMarket ?? undefined);
  const [defaultMode, setDefaultMode] = useState(detail.defaultMode);
  const [reasoningKeyDraft, setReasoningKeyDraft] = useState(modelKey(detail.reasoningProviderId, detail.reasoningModelId));
  const [imageKeyDraft, setImageKeyDraft] = useState(modelKey(detail.imageProviderId, detail.imageModelId));
  const [imageResolution, setImageResolution] = useState(detail.imageResolution);
  const [imageAspectRatio, setImageAspectRatio] = useState(detail.imageAspectRatio);
  const setImageRatio = (value: ProjectDetail["imageAspectRatio"]) => {
    setImageAspectRatio(value);
    onRatioChange?.(value);
  };
  useEffect(() => onRatioChange?.(imageAspectRatio), [imageAspectRatio, onRatioChange]);
  const [candidatesPerType, setCandidatesPerType] = useState(detail.candidatesPerType);
  const candidateRef = useRef(detail.candidatesPerType);
  const candidatePending = useRef(false);
  const candidateQueue = useRef(Promise.resolve());
  const projectSaveQueue = useRef(Promise.resolve());
  const handledCopywritingJobs = useRef(new Set<string>());

  useEffect(() => setName(detail.name), [detail.name]);
  useEffect(() => {
    setDescription(detail.productDescription ?? "");
    setFacts(toLines(detail.verifiedFacts));
    setClaims(toLines(detail.prohibitedClaims));
  }, [detail.productDescription, detail.verifiedFacts, detail.prohibitedClaims]);
  useEffect(() => {
    setCopyLanguage(copyLanguageLabel(effectiveLanguage));
    setSavedCopyLanguage(effectiveLanguage);
  }, [effectiveLanguage]);
  useEffect(() => setPromptLanguage(detail.promptLanguage), [detail.promptLanguage]);
  useEffect(() => setPlatformTarget(detail.platformTargets[0]), [detail.platformTargets]);
  useEffect(() => setTargetMarket(detail.targetMarket ?? undefined), [detail.targetMarket]);
  useEffect(() => setDefaultMode(detail.defaultMode), [detail.defaultMode]);
  useEffect(() => setReasoningKeyDraft(modelKey(detail.reasoningProviderId, detail.reasoningModelId)), [detail.reasoningProviderId, detail.reasoningModelId]);
  useEffect(() => setImageKeyDraft(modelKey(detail.imageProviderId, detail.imageModelId)), [detail.imageProviderId, detail.imageModelId]);
  useEffect(() => setImageResolution(detail.imageResolution), [detail.imageResolution]);
  useEffect(() => setImageAspectRatio(detail.imageAspectRatio), [detail.imageAspectRatio]);
  useEffect(() => {
    if (candidatePending.current) return;
    candidateRef.current = detail.candidatesPerType;
    setCandidatesPerType(detail.candidatesPerType);
  }, [detail.candidatesPerType]);
  useEffect(() => {
    if (dressFormSelected || fixedShotIds.length > 0 || visibleCatalog.length === 0) return;
    if (selected.some((id) => templateMatchesProductType(id, productType))) return;
    setSelected((current) => [...current, visibleCatalog[0]!.id]);
  }, [dressFormSelected, fixedShotIds.length, productType, selected, visibleCatalog]);

  useEffect(() => {
    if (fixedShotIds.length > 0 && selectionMode !== "MANUAL") setSelectionMode("MANUAL");
  }, [fixedShotIds.length, selectionMode]);

  // 自定义模板删除后同步清掉勾选，避免提交规划时被服务端按未知模板拒绝
  useEffect(() => {
    setSelected((current) => {
      const available = new Set([...catalog.map((template) => template.id), ...userTemplates.map((template) => template.id)]);
      const next = current.filter((id) => available.has(id));
      return next.length === current.length ? current : next;
    });
  }, [catalog, userTemplates]);

  const save = async (body: UpdateProjectInput, failureTitle: string) => {
    projectSaveQueue.current = projectSaveQueue.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await updateProject.mutateAsync(body);
        } catch (error) {
          notification.error({ title: failureTitle, description: errorText(error) });
        }
      });
    await projectSaveQueue.current;
  };

  const saveOptimistic = async <T,>(next: T, setValue: (value: T) => void, previous: T, body: UpdateProjectInput, failureTitle: string) => {
    setValue(next);
    projectSaveQueue.current = projectSaveQueue.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await updateProject.mutateAsync(body);
        } catch (error) {
          setValue(previous);
          notification.error({ title: failureTitle, description: errorText(error) });
        }
      });
    await projectSaveQueue.current;
  };

  const changeCandidates = (delta: number) => {
    const next = Math.min(4, Math.max(1, candidateRef.current + delta));
    if (next === candidateRef.current) return;
    candidateRef.current = next;
    candidatePending.current = true;
    setCandidatesPerType(next);
    candidateQueue.current = candidateQueue.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await updateProject.mutateAsync({ candidatesPerType: next });
          if (candidateRef.current === next) candidatePending.current = false;
        } catch (error) {
          if (candidateRef.current === next) {
            candidatePending.current = false;
            candidateRef.current = detail.candidatesPerType;
            setCandidatesPerType(detail.candidatesPerType);
          }
          notification.error({ title: "保存出图数失败", description: errorText(error) });
        }
      });
  };

  const commitName = async () => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === detail.name) {
      setName(detail.name);
      return;
    }
    await save({ name: trimmed }, "保存名称失败");
  };

  const changeMarket = (market: Exclude<TargetMarket, null> | undefined) => {
    // 清除市场时保留商家单独指定的其他语种。切换市场与对应语种只提交一次。
    const language = !market && savedCopyLanguage !== marketLanguage(targetMarket)
      ? savedCopyLanguage : marketLanguage(market);
    void saveOptimistic(
      { market, language },
      (next) => {
        setTargetMarket(next.market);
        setCopyLanguage(copyLanguageLabel(next.language));
        setSavedCopyLanguage(next.language);
      },
      { market: targetMarket, language: savedCopyLanguage },
      { targetMarket: market ?? null, copyLanguage: language || null },
      "保存目标市场和文案语种失败",
    );
  };

  const commitCopyLanguage = (value: string) => {
    const next = resolveCopyLanguage(value) || marketLanguage(targetMarket);
    setCopyLanguage(copyLanguageLabel(next));
    if (next === savedCopyLanguage) return;
    void saveOptimistic(next, (language) => {
      setSavedCopyLanguage(language);
      setCopyLanguage(copyLanguageLabel(language));
    }, savedCopyLanguage, { copyLanguage: next || null }, "保存文案语种失败");
  };

  const planning = isActiveJob(job);
  // 重试会原样重放任务输入，旧的自动出图任务只能按当前配置重新规划。
  const canRetryPlan = job?.status === "FAILED" && job.retryable && !job.referenceSeries && !job.input?.autoGenerate
    && selectionMode !== "SUITE" && !inferFromImages && !activeSelectedSkillRecipes.length
    && !job.input?.autoInferenceCount && !job.input?.ecommerceSkillRecipeIds;
  const pixelProtectionUnavailable = defaultMode === "PIXEL_PROTECTED" && productCount === 0;
  const imagesPending = useProjectImagesPending(detail.id);
  const waitingForImages = inferFromImages && imagesPending;
  const planningUnavailable = pixelProtectionUnavailable || waitingForImages || (inferFromImages && (!productCount || overImageLimit));
  const copywritingJobQuery = useJob(detail.id, activeCopywritingJob?.id);
  const copywritingJob = copywritingJobQuery.data;
  const copywritingResult = useCopywritingResult(
    activeCopywritingJob?.id,
    copywritingJob?.status === "SUCCEEDED",
  );
  const reasoningOptions = modelOptions(providers.data?.items ?? [], "reasoning");
  const imageOptions = modelOptions(providers.data?.items ?? [], "image");
  const reasoningKey = reasoningKeyDraft;
  const imageKey = imageKeyDraft;
  const webResearchAvailable = health.data?.webResearchAvailable === true;
  const configuredReasoningModel = providers.data?.items
    .find((provider) => provider.id === detail.reasoningProviderId)
    ?.models.find((model) => model.id === detail.reasoningModelId);
  const copywritingUnavailableReason = productCount === 0
    ? "请先上传至少一张产品图"
    : providers.data && !configuredReasoningModel
      ? "推理模型未配置或已失效，请在下方重新选择"
      : configuredReasoningModel && !configuredReasoningModel.supportsVision
        ? "当前推理模型不支持图片识别"
        : undefined;
  const copywritingActive = createCopywriting.isPending || (Boolean(activeCopywritingJob) && !copywritingJob) || copywritingJob?.status === "QUEUED" || copywritingJob?.status === "RUNNING";
  const splitKey = (value: string) => {
    const [providerId, modelId] = value.split("::");
    return { providerId: providerId!, modelId: modelId! };
  };

  const toggleType = (id: string) => {
    setSelected((current) => {
      if (current.includes(id)) {
        return current.length === 1 && fixedShotIds.length === 0 && !dressFormSelected ? current : current.filter((item) => item !== id);
      }
      return [...current, id];
    });
  };

  const changeProductType = (next: ProductType) => {
    setProductType(next);
    setSelectedSkillRecipes((ids) => ids.filter((id) => recipeMatchesProductType(id, next)));
    setDressFormAdultProps(false);
    try { sessionStorage.setItem("ecomgen.productType." + detail.id, next); } catch { /* 仍保留当前面板的选择。 */ }
  };

  // 套图分镜选择：按套图分组展示，避免不同模板的分镜混在一起；组内可全部清空。
  // 只回读已选分镜所属的套图（工作台不再拉全量目录），未选择时不发请求。
  const selectedSuiteIds = useMemo(
    () => [...new Set(selectedSuiteShots.map((assetType) => assetType.split("::")[0] ?? assetType))],
    [selectedSuiteShots],
  );
  const selectedSuitesQuery = useSuiteSummaries(selectedSuiteIds);
  const selectedSuites = selectedSuitesQuery.data ?? [];

  const selectedShotGroups = useMemo(() => {
    const groups: Array<{ suiteId: string; suiteName: string; shots: Array<{ assetType: string; label: string }> }> = [];
    for (const assetType of selectedSuiteShots) {
      const suiteId = assetType.split("::")[0] ?? assetType;
      const suite = selectedSuites.find((item) => item.id === suiteId);
      let group = groups.find((item) => item.suiteId === suiteId);
      if (!group) {
        group = { suiteId, suiteName: suite?.name ?? suiteId, shots: [] };
        groups.push(group);
      }
      const shot = suite?.shots.find((item) => `${suite.id}::${item.shotId}` === assetType);
      group.shots.push({ assetType, label: shot?.displayName ?? assetType });
    }
    return groups;
  }, [selectedSuiteShots, selectedSuites]);

  const startCopywriting = async (target: CopywritingTarget) => {
    if (copywritingUnavailableReason) {
      notification.warning({ title: copywritingUnavailableReason });
      return;
    }
    try {
      const created = await createCopywriting.mutateAsync({
        target, regenerationKey: randomUuid(),
        ...(target === "PLANNING_INSTRUCTION" && inferFromImages ? {
          userInstruction: "为看图自动推理的电商套图写补充说明。参考版式、标题层级和图形标注，按商品特点搭配不同用途的图片。避免把每张都写成相似的生活场景。",
        } : {}),
      });
      setActiveCopywritingJob({ id: created.id, target });
    } catch (error) {
      notification.error({ title: "AI 帮写提交失败", description: errorText(error) });
    }
  };

  useEffect(() => {
    if (!copywritingResult.data || !activeCopywritingJob || handledCopywritingJobs.current.has(activeCopywritingJob.id)) return;
    handledCopywritingJobs.current.add(activeCopywritingJob.id);
    if (copywritingResult.data.target === "PRODUCT_DESCRIPTION") {
      setDescription(copywritingResult.data.content);
      void save({ productDescription: copywritingResult.data.content }, "保存 AI 商品描述失败");
      return;
    }
    setInstruction(copywritingResult.data.content);
  }, [activeCopywritingJob, copywritingResult.data]);

  useEffect(() => {
    if (!copywritingJob || copywritingJob.status !== "FAILED" || handledCopywritingJobs.current.has(copywritingJob.id)) return;
    handledCopywritingJobs.current.add(copywritingJob.id);
    notification.error({ title: "AI 帮写失败", description: jobErrorText(copywritingJob) ?? "生成服务未返回文案" });
  }, [copywritingJob, notification]);

  const submitPlan = async () => {
    const fixedShotsSelected = fixedShotIds.length > 0;
    const aiMode = selectionMode === "AI" && !fixedShotsSelected;
    const suiteMode = selectionMode === "SUITE" && !fixedShotsSelected;
    const manualMode = !aiMode && !suiteMode;
    const selectedForProductType = selected.filter((id) => templateMatchesProductType(id, productType));
    if (planningUnavailable) return;
    if (manualMode && selectedForProductType.length === 0 && !fixedShotsSelected && !dressFormSelected) {
      notification.error({ title: "至少选择一种图片类型" });
      return;
    }
    if (suiteMode && selectedSuiteShots.length === 0) {
      notification.error({ title: "至少选择一个套图分镜" });
      return;
    }
    try {
      const created = await createPlan.mutateAsync({
        autoGenerate: false,
        planningMode: aiMode ? "AI" : "MANUAL",
        requestedTypes: manualMode && selectedForProductType.length > 0
          ? selectedForProductType
          : undefined,
        requestedFixedShotIds: fixedShotsSelected ? fixedShotIds : undefined,
        requestedSuiteShots: suiteMode ? selectedSuiteShots : undefined,
        ecommerceSkillRecipeIds: suiteMode || activeSelectedSkillRecipes.length === 0 ? undefined : activeSelectedSkillRecipes,
        ...(canSelectAdultProps && dressFormAdultProps ? { dressFormAdultProps: true } : {}),
        userInstruction: instruction.trim() || undefined,
        candidatesPerType,
        ...(aiMode ? { targetImageCount: planningCount } : {}),
        ...(aiMode && totalInferenceCount ? { autoInferenceCount: totalInferenceCount } : {}),
        ...(aiMode && referenceStyleCount ? { referenceStyleCount } : {}),
        imageResolution,
        imageAspectRatio,
        regenerationKey: job?.status === "SUCCEEDED" ? randomUuid() : undefined,
      });
      if (manualMode && (selectedForProductType.length > 0 || dressFormSelected)) {
        saveImageTypes(detail.id, selectedForProductType);
      }
      saveFixedShotIds(detail.id, fixedShotIds);
      onPlanSubmitted(created);
      if (created.reused) {
        notification.info({
          title: "已使用已有规划",
          description: "当前配置与上次规划相同，系统复用了已有结果；修改配置或补充说明后可重新规划。",
        });
      }
    } catch (error) {
      notification.error({ title: "规划提交失败", description: errorText(error) });
    }
  };

  const applySnapshot = async (snapshotId: string) => {
    try {
      const { snapshot } = await applyPlanningSnapshot.mutateAsync(snapshotId);
      const { project, planning } = snapshot.payload;
      setName(project.name); setDescription(project.productDescription ?? "");
      setFacts(toLines(project.verifiedFacts)); setClaims(toLines(project.prohibitedClaims));
      const language = project.copyLanguage ?? marketLanguage(project.targetMarket);
      setCopyLanguage(copyLanguageLabel(language)); setSavedCopyLanguage(language);
      setPromptLanguage(project.promptLanguage ?? "CHINESE");
      setPlatformTarget(project.platformTargets[0]); setTargetMarket(project.targetMarket ?? undefined);
      setDefaultMode(project.defaultMode); setReasoningKeyDraft(modelKey(project.reasoningProviderId, project.reasoningModelId));
      setImageKeyDraft(modelKey(project.imageProviderId, project.imageModelId)); setImageResolution(project.imageResolution);
      setImageAspectRatio(project.imageAspectRatio); candidateRef.current = project.candidatesPerType; setCandidatesPerType(project.candidatesPerType);
      const snapshotShots = planning.requestedSuiteShots ?? [];
      const fixedShotIds = planning.requestedFixedShotIds ?? [];
      setFixedShotIds(fixedShotIds);
      setSelectionMode(planning.planningMode === "AI" && fixedShotIds.length === 0 ? "AI" : snapshotShots.length > 0 ? "SUITE" : "MANUAL");
      setSelected(planning.requestedTypes);
      setSelectedSuiteShots(snapshotShots);
      setSelectedSkillRecipes(planning.ecommerceSkillRecipeIds ?? []);
      setInferenceChoice(planning.autoInferenceCount ?? null);
      setDressFormAdultProps(planning.dressFormAdultProps === true);
      setTargetImageCount(planning.targetImageCount ?? DEFAULT_TARGET_IMAGE_COUNT); setInstruction(planning.userInstruction ?? "");
      if (planning.requestedTypes.length > 0) saveImageTypes(detail.id, planning.requestedTypes);
      saveFixedShotIds(detail.id, fixedShotIds);
      const otherCategory = planning.ecommerceSkillRecipeIds?.some((id) => !recipeMatchesProductType(id, productType));
      notification.success({ title: "已套用最近配置", description: otherCategory ? "只启用当前分类的配方，切换出图分类可查看其他配方。" : undefined });
    } catch (error) {
      notification.error({ title: "套用配置失败", description: errorText(error) });
    }
  };

  return (
    <div className={styles.setup}>
      <p className={styles.sectionTitle}>
        <Package size={14} strokeWidth={1.75} aria-hidden className={styles.sectionTitleIcon} />
        商品
      </p>
      <Input
        aria-label="项目名称"
        className={styles.nameInput}
        value={name}
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => void commitName()}
      />
      <Popover
        placement="bottom"
        trigger="click"
        arrow={false}
        styles={{ container: snapshotPopoverStyle }}
        content={<div className={styles.snapshotList}>{planningSnapshots.data?.length ? planningSnapshots.data.map((snapshot) => {
          const aiMode = snapshot.payload.planning.planningMode === "AI";
          const dressForm = snapshot.payload.planning.ecommerceSkillRecipeIds?.includes(DRESS_FORM_RECIPE_ID);
          const manualCount = snapshot.payload.planning.requestedTypes.length
            + (snapshot.payload.planning.requestedFixedShotIds?.length ?? 0)
            + (snapshot.payload.planning.requestedSuiteShots?.length ?? 0)
            + (dressForm ? MIN_DRESS_FORM_SHOTS : 0);
          const imageCount = snapshot.payload.planning.targetImageCount ?? manualCount;
          const inferred = snapshot.payload.planning.autoInferenceCount;
          const stylesCount = snapshot.payload.planning.referenceStyleCount ?? 0;
          const countLabel = inferred ? `${imageCount} 张${stylesCount ? ` · 参考图风格 ${stylesCount} 张` : ""} · 推理 ${inferred - stylesCount} 张` : dressForm ? `${aiMode ? "最多" : "至少"} ${imageCount} 张` : `${imageCount} 张`;
          const platform = snapshot.payload.project.platformTargets[0] ? PLATFORM_LABEL[snapshot.payload.project.platformTargets[0]] ?? "—" : "—";
          const market = MARKET_OPTIONS.find((option) => option.value === snapshot.payload.project.targetMarket)?.label ?? "—";
          const mode = snapshot.payload.project.defaultMode === "PIXEL_PROTECTED" ? "像素保护" : "创意模式";
          return (
            <Tooltip key={snapshot.id} placement="right" arrow={false} mouseEnterDelay={0.3} title={<div className={styles.snapshotPreview}>
              <p className={styles.snapshotPreviewText}>{platform} · {market} · {mode} · {countLabel}</p>
              {snapshot.payload.project.productDescription ? <p className={styles.snapshotPreviewDesc}>{snapshot.payload.project.productDescription}</p> : null}
              {snapshot.payload.planning.userInstruction ? <p className={styles.snapshotPreviewText}>补充说明：{snapshot.payload.planning.userInstruction}</p> : null}
            </div>}>
              <button type="button" disabled={applyPlanningSnapshot.isPending} onClick={() => void applySnapshot(snapshot.id)}>
                <span className={styles.snapshotMain}>
                  <strong>{formatDateTime(snapshot.createdAt)}</strong>
                  <span className={styles.snapshotMode} data-ai={aiMode}>{aiMode ? "AI 规划" : "手动选择"}</span>
                </span>
                <span className={styles.snapshotCount}>{countLabel}</span>
              </button>
            </Tooltip>
          );
        }) : <p>生成分镜后会自动保留配置。</p>}</div>}
      >
        <Button className={styles.snapshotTrigger} size="small" icon={<History size={14} strokeWidth={1.75} />}>最近配置</Button>
      </Popover>
      <Section title="市场与创作" icon={<Globe2 size={14} strokeWidth={1.75} aria-hidden />}>
        <div className={styles.compactFields}>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelTitle}><Store size={13} strokeWidth={1.75} aria-hidden />目标平台</span>
            <Select
              aria-label="目标平台"
              allowClear
              placeholder="请选择目标平台"
              value={platformTarget}
              options={(Object.entries(PLATFORM_LABEL) as Array<[keyof typeof PLATFORM_LABEL, string]>).map(([value, label]) => ({ value, label }))}
              onChange={(value: keyof typeof PLATFORM_LABEL | undefined) => void saveOptimistic(value, setPlatformTarget, platformTarget, { platformTargets: value ? [value] : [] }, "保存平台失败")}
            />
          </label>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelTitle}><MapPin size={13} strokeWidth={1.75} aria-hidden />目标市场</span>
            <Select
              aria-label="目标市场"
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="请选择目标市场"
              value={targetMarket}
              options={MARKET_OPTIONS}
              onChange={changeMarket}
            />
          </label>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelTitle}><Languages size={13} strokeWidth={1.75} aria-hidden />文案语种</span>
            <AutoComplete
              aria-label="文案语种"
              allowClear
              value={copyLanguage || undefined}
              options={COPY_LANGUAGE_AUTOCOMPLETE_OPTIONS}
              placeholder="请选择或输入文案语种"
              filterOption={(input, option) => copyLanguageOptionMatches(input, String(option?.value ?? ""))}
              onChange={(value) => setCopyLanguage(value)}
              onSelect={(value) => commitCopyLanguage(value)}
              onBlur={() => commitCopyLanguage(copyLanguage)}
              onClear={() => commitCopyLanguage("")}
            />
          </label>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelTitle}><Type size={13} strokeWidth={1.75} aria-hidden />提示词语种</span>
            <Select
              aria-label="提示词语种"
              value={promptLanguage}
              options={[
                { value: "CHINESE", label: "中文提示词" },
                { value: "ENGLISH", label: "英文提示词" },
              ]}
              onChange={(value: PromptLanguage) => void saveOptimistic(value, setPromptLanguage, promptLanguage, { promptLanguage: value }, "保存提示词语种失败")}
            />
          </label>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelTitle}><Sparkles size={13} strokeWidth={1.75} aria-hidden />默认模式</span>
            <Select
              aria-label="默认模式"
              value={defaultMode}
              options={[
                { value: "CREATIVE", label: "创意模式 · 允许场景创作" },
                { value: "PIXEL_PROTECTED", label: "像素保护 · 保留主体像素" },
              ]}
              onChange={(value) => void saveOptimistic(value, setDefaultMode, defaultMode, { defaultMode: value }, "保存模式失败")}
            />
          </label>
        </div>
      </Section>

      <Section title="核心卖点" icon={<Sparkles size={14} strokeWidth={1.75} aria-hidden />}>
        <label className={styles.fieldLabel}>
          商品描述
          <div className={styles.aiTextArea}>
            <Input.TextArea
              aria-label="商品描述"
              rows={3}
              maxLength={400}
              value={description}
              placeholder="描述产品特点、目标人群和使用场景；具体可宣称参数请填写在下方。"
              onChange={(event) => setDescription(event.target.value)}
              onBlur={() => {
                const next = description.trim();
                if (next === (detail.productDescription ?? "")) return;
                void save({ productDescription: next || null }, "保存描述失败");
              }}
            />
            <AiWriteButton
              label="AI 帮写商品描述"
              disabled={Boolean(copywritingUnavailableReason) || copywritingActive}
              loading={copywritingActive && activeCopywritingJob?.target === "PRODUCT_DESCRIPTION"}
              reason={copywritingUnavailableReason}
              onClick={() => void startCopywriting("PRODUCT_DESCRIPTION")}
            />
          </div>
        </label>
        <label className={styles.fieldLabel}>
          已核验事实（每行一条）
          <Input.TextArea
            aria-label="已核验事实"
            rows={3}
            value={facts}
            placeholder="每行一条，例如：续航 8 小时"
            onChange={(event) => setFacts(event.target.value)}
            onBlur={() => {
              if (facts === toLines(detail.verifiedFacts)) return;
              void save({ verifiedFacts: splitLines(facts) }, "保存事实失败");
            }}
          />
        </label>
        <label className={styles.fieldLabel}>
          禁止宣称（每行一条）
          <Input.TextArea
            aria-label="禁止宣称"
            rows={2}
            value={claims}
            placeholder="每行一条，例如：医用级"
            onChange={(event) => setClaims(event.target.value)}
            onBlur={() => {
              if (claims === toLines(detail.prohibitedClaims)) return;
              void save({ prohibitedClaims: splitLines(claims) }, "保存禁止宣称失败");
            }}
          />
        </label>
      </Section>

      <Section title="出图参数" icon={<SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden />}>
        <div className={styles.paramGrid}>
          <label className={styles.fieldLabel}>
            推理模型
            <Select
              aria-label="推理模型"
              value={reasoningOptions.some((item) => item.value === reasoningKey) ? reasoningKey : undefined}
              options={reasoningOptions}
              placeholder="选择推理模型"
              onChange={(value) => void saveOptimistic(value, setReasoningKeyDraft, reasoningKeyDraft, { reasoningModel: splitKey(value) }, "保存推理模型失败")}
            />
          </label>
          <label className={styles.fieldLabel}>
            生图模型
            <Select
              aria-label="生图模型"
              value={imageOptions.some((item) => item.value === imageKey) ? imageKey : undefined}
              options={imageOptions}
              placeholder="选择生图模型"
              onChange={(value) => void saveOptimistic(value, setImageKeyDraft, imageKeyDraft, { imageModel: splitKey(value) }, "保存生图模型失败")}
            />
          </label>
          <label className={styles.fieldLabel}>
            分辨率
            <Select
              aria-label="分辨率"
              value={imageResolution}
              options={Object.entries(RESOLUTION_LABEL).map(([value, label]) => ({ value, label }))}
              onChange={(value) => void saveOptimistic(value, setImageResolution, imageResolution, { imageResolution: value }, "保存分辨率失败")}
            />
          </label>
          <label className={styles.fieldLabel}>
            图片比例
            <Select
              aria-label="图片比例"
              value={imageAspectRatio}
              options={ASPECT_SELECT_OPTIONS}
              optionRender={renderAspectOption}
              onChange={(value) => void saveOptimistic(value, setImageRatio, imageAspectRatio, { imageAspectRatio: value }, "保存比例失败")}
            />
          </label>
        </div>
        <div className={styles.stepper}>
          <span>每类型出图数</span>
          <button
            type="button"
            aria-label="减少出图数"
            disabled={candidatesPerType <= 1}
            onClick={() => changeCandidates(-1)}
          >
            −
          </button>
          <strong>{candidatesPerType}</strong>
          <button
            type="button"
            aria-label="增加出图数"
            disabled={candidatesPerType >= 4}
            onClick={() => changeCandidates(1)}
          >
            +
          </button>
        </div>
      </Section>

      <Section title="出图类型" icon={<Layers3 size={14} strokeWidth={1.75} aria-hidden />}>
        <Button block size="small" onClick={() => { const next = new URLSearchParams(window.location.search); next.set("xiaohongshu", "1"); next.set("autofill", "1"); window.history.pushState(null, "", window.location.pathname + "?" + next); window.dispatchEvent(new PopStateEvent("popstate")); }}>小红书图文 · 3:4 / 5 页</Button>
        <div className={styles.kindToggle} role="group" aria-label="规划方式">
          <button type="button" data-active={selectionMode === "AI"} disabled={fixedShotIds.length > 0} onClick={() => setSelectionMode("AI")}>
            AI 智能规划
          </button>
          <button type="button" data-active={selectionMode === "MANUAL"} onClick={() => setSelectionMode("MANUAL")}>
            手动选择
          </button>
          <button type="button" data-active={selectionMode === "SUITE"} disabled={fixedShotIds.length > 0} onClick={() => setSelectionMode("SUITE")}>
            套图
          </button>
        </div>
        {fixedShotIds.length > 0 ? (
          <p className={styles.fixedShotSummary}>已选择 {fixedShotIds.length} 个固定分镜，本次将按固定范围手动规划。</p>
        ) : null}
        <div className={styles.productTypePicker}>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelTitle}>出图分类</span>
            <select
              className={styles.productTypeSelect}
              aria-label="出图分类"
              value={productType}
              onChange={(event) => changeProductType(event.currentTarget.value as ProductType)}
            >
              {PRODUCT_TYPE_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <p className={styles.hint}>{PRODUCT_TYPE_OPTIONS.find((option) => option.value === productType)?.hint}</p>
        </div>
        {selectionMode !== "SUITE" ? (
          <div className={styles.recipePicker}>
            <div className={styles.recipeHead}>
              <span className={styles.fieldLabelTitle}>电商视觉配方</span>
              {selectionMode === "AI" ? (
                <button type="button" className={styles.inferenceButton} aria-pressed={inferFromImages}
                  onClick={() => setInferenceChoice(inferFromImages ? null : "ALL")}>
                  <Sparkles size={14} aria-hidden />根据已上传的图片自动推理
                </button>
              ) : null}
            </div>
            {inferFromImages ? (
              <div className={styles.inferencePanel}>
                <div className={styles.stepper}>
                  <span>自动推理张数</span>
                  <button type="button" aria-label="减少自动推理张数" disabled={totalInferenceCount <= minInference} onClick={() => setInferenceChoice(totalInferenceCount - 1)}>−</button>
                  <strong>{inferenceCount}</strong>
                  <button type="button" aria-label="增加自动推理张数" disabled={totalInferenceCount >= inferenceLimit} onClick={() => setInferenceChoice(totalInferenceCount + 1)}>+</button>
                </div>
                <p className={styles.researchHint}>
                  {overImageLimit ? `请先将产品图减至 ${MAX_PRODUCT_IMAGE_ASSETS} 张以内，产品图和参考图合计不超过 ${MAX_PROJECT_IMAGE_ASSETS} 张。` : productCount ? `分析 ${productCount} 张产品图${referenceCount ? `，逐张分析 ${referenceStyleCount} 张参考图的构图、光影、配色和版式，每张对应一镜` : ""}，按平台要求搭配主图、卖点图、款式和场景。功能参数请填入「已核验事实」。${detail.webResearchEnabled && webResearchAvailable ? "可联网研究构图。" : "本次不联网。"}` : "请先上传至少一张产品图。参考图可选。"}
                </p>
              </div>
            ) : null}
            <div className={styles.chipRow}>
              {visibleRecipes.map((recipe) => {
                const on = selectedSkillRecipes.includes(recipe.id);
                return <button key={recipe.id} type="button" className={styles.chip} data-on={on} aria-pressed={on} title={recipe.description} onClick={() => {
                  setSelectedSkillRecipes((current) => on ? current.filter((id) => id !== recipe.id) : [...current, recipe.id]);
                }}>{recipe.name}</button>;
              })}
            </div>
            {dressFormSelected ? <p className={styles.hint}>暖米白人台直接放在胡桃木桌上，后方用虚化花瓶点缀。至少上传一张商品原图，默认拍正面、左右侧面和背面。左右以人台自身为准。</p> : null}
          </div>
        ) : null}
        {selectionMode === "SUITE" ? (
          <>
            <div className={styles.suitePanelHead}>
              <span className={styles.suitePanelTitle}>
                <Images size={14} strokeWidth={1.75} aria-hidden /> 套图分镜
                {selectedSuiteShots.length > 0 ? <em>{selectedSuiteShots.length} 个</em> : null}
              </span>
              <Button
                size="small"
                type={selectedSuiteShots.length > 0 ? "default" : "primary"}
                onClick={() => setSuitePickerOpen(true)}
              >
                {selectedSuiteShots.length > 0 ? "调整选择" : "选择分镜"}
              </Button>
            </div>
            {selectedSuiteShots.length > 0 ? (
              <div className={styles.suiteGroups}>
                {selectedShotGroups.map((group) => (
                  <div key={group.suiteId} className={styles.suiteGroup}>
                    <div className={styles.suiteGroupHead}>
                      <span title={group.suiteName}>{group.suiteName} · {group.shots.length} 个分镜</span>
                      <Button size="small" type="link" onClick={() => setEditingSuite(group.suiteId)}>编辑提示词</Button>
                    </div>
                    <div className={styles.chipRow}>
                      {group.shots.map(({ assetType, label }) => (
                        <button
                          key={assetType}
                          type="button"
                          className={styles.chip}
                          data-on
                          data-suite
                          title="点击取消选择"
                          onClick={() => setSelectedSuiteShots((current) => current.filter((item) => item !== assetType))}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className={styles.suiteHint}>从套图模板里挑选分镜，每个分镜生成一张属于你商品的图片。</p>
            )}
          </>
        ) : selectionMode === "MANUAL" ? (
          <>
            <div className={styles.chipRow}>
              {visibleCatalog.map((item) => {
                const on = selected.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={styles.chip}
                    data-on={on}
                    aria-pressed={on}
                    onClick={() => toggleType(item.id)}
                  >
                    {item.name}
                  </button>
                );
              })}
              {userTemplates.map((item) => {
                const on = selected.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={styles.chip}
                    data-on={on}
                    data-custom
                    title="自定义模板"
                    aria-pressed={on}
                    onClick={() => toggleType(item.id)}
                  >
                    {item.name}
                  </button>
                );
              })}
            </div>
            <button type="button" className={styles.manageTemplates} onClick={() => setManagerOpen(true)}>
              管理自定义模板
            </button>
          </>
        ) : (
          <>
            {inferFromImages ? (
              <p className={styles.allocationSummary} aria-live="polite">{allocationSummary}</p>
            ) : (
              <p className={styles.hint}>{activeSelectedSkillRecipes.length > 1 ? `已选 ${activeSelectedSkillRecipes.length} 个配方，${planningCount} 镜将按选择顺序平均分配，每个配方至少 1 镜。` : dressFormSelected ? "第 5、6 镜补左右前 45°。上限为 9 张及以上时安排左右后 45°，并按原图补工艺细节。" : "可多选配方。不选时，AI 会根据商品卖点和素材安排分镜。"}</p>
            )}
            <div className={styles.stepper}>
              <span>{dressFormOnly ? "规划图片上限" : inferFromImages ? "规划总张数" : "规划图片数"}</span>
              <button
                type="button"
                aria-label="减少规划图片数"
                disabled={planningCount <= minPlanningCount}
                onClick={() => setTargetImageCount(planningCount - 1)}
              >
                −
              </button>
              <strong>{planningCount}</strong>
              <button
                type="button"
                aria-label="增加规划图片数"
                disabled={planningCount >= (inferFromImages ? planningShotLimit(referenceStyleCount, recipeMinimum) : MAX_TARGET_IMAGE_COUNT)}
                onClick={() => setTargetImageCount(planningCount + 1)}
              >
                +
              </button>
            </div>
            {canSelectAdultProps ? (
              <div className={styles.researchControl}>
                <div>
                  <span className={styles.researchLabel}>成人道具氛围图</span>
                  <p className={styles.researchHint}>仅用于明确为成人情趣主题的服装。开启后，第 9 镜到所选上限每镜安排不同的道具搭配。</p>
                </div>
                <Switch aria-label="成人道具氛围图" checked={dressFormAdultProps} onChange={setDressFormAdultProps} />
              </div>
            ) : null}
          </>
        )}
        <div className={styles.aiTextArea}>
          <Input.TextArea
            aria-label="补充说明"
            value={instruction}
            maxLength={4000}
            rows={3}
            placeholder="补充画面限制、构图偏好或不要出现的内容（可选）"
            onChange={(event) => setInstruction(event.target.value)}
          />
          <AiWriteButton
            label="AI 帮写补充说明"
            disabled={Boolean(copywritingUnavailableReason) || copywritingActive}
            loading={copywritingActive && activeCopywritingJob?.target === "PLANNING_INSTRUCTION"}
            reason={copywritingUnavailableReason}
            onClick={() => void startCopywriting("PLANNING_INSTRUCTION")}
          />
        </div>
        <div className={styles.researchControl}>
          <div>
            <span className={styles.researchLabel}><Globe2 size={14} strokeWidth={1.75} aria-hidden /> 联网视觉研究</span>
            <p className={styles.researchHint}>仅检索近期构图、光线、材质表现和平台版式；不会搜索或补充商品事实。</p>
          </div>
          <Tooltip title={webResearchAvailable ? "搜索服务已配置，启用后本项目的分镜规划可使用视觉研究" : "服务端尚未配置搜索 API Key，暂不能开启"}>
            <Switch
              aria-label="联网视觉研究"
              checked={detail.webResearchEnabled}
              disabled={!webResearchAvailable || updateProject.isPending}
              onChange={(webResearchEnabled) => void save({ webResearchEnabled }, "保存联网视觉研究设置失败")}
            />
          </Tooltip>
        </div>
        {detail.webResearchEnabled && !webResearchAvailable ? <p className={styles.researchUnavailable}>服务端未配置搜索服务，本次规划不会联网。</p> : null}
      </Section>

      {defaultMode === "PIXEL_PROTECTED" && productCount === 0 ? (
        <p className={styles.banner}>像素保护需要至少一张产品图，否则生成会失败。</p>
      ) : null}
      {job?.status === "FAILED" && jobErrorText(job) ? <p className={styles.jobError}>{jobErrorText(job)}</p> : null}
      {job?.status === "QUEUED" || job?.status === "RUNNING" ? (
        <p className={styles.jobStatus}>{job.status === "QUEUED" ? "排队中" : "规划中"}</p>
      ) : null}
      {canRetryPlan ? (
        <Button
          disabled={pixelProtectionUnavailable}
          loading={retryJob.isPending}
          onClick={() => retryJob.mutate(job.id, {
            onSuccess: onPlanSubmitted,
            onError: (error) => notification.error({ title: "重试规划失败", description: errorText(error) }),
          })}
        >
          重试规划
        </Button>
      ) : (
        <Button type="primary" disabled={planningUnavailable} loading={createPlan.isPending || planning} onClick={() => void submitPlan()}>
          {waitingForImages ? "正在同步图片…" : "生成分镜"}
        </Button>
      )}

      <UserTemplateManager
        open={managerOpen}
        items={userTemplates}
        onClose={() => setManagerOpen(false)}
      />

      {editingSuite && (
        <SuitePromptEditor
          suiteId={editingSuite}
          selected={selectedSuiteShots}
          onChange={setSelectedSuiteShots}
          onClose={() => setEditingSuite(undefined)}
        />
      )}
      <SuitePickerDialog
        open={suitePickerOpen}
        value={selectedSuiteShots}
        onChange={setSelectedSuiteShots}
        onClose={() => setSuitePickerOpen(false)}
      />
    </div>
  );
}

function AiWriteButton({ label, disabled, loading, reason, onClick }: {
  label: string;
  disabled: boolean;
  loading: boolean;
  reason: string | undefined;
  onClick: () => void;
}) {
  const button = (
    <button type="button" className={styles.aiWriteButton} aria-label={label} disabled={disabled} onClick={onClick}>
      <WandSparkles size={14} strokeWidth={1.8} aria-hidden />
      <span>{loading ? "生成中" : "AI 帮写"}</span>
    </button>
  );
  const wrapped = <span className={styles.aiWriteTooltip}>{button}</span>;
  return reason ? <Tooltip title={reason}>{wrapped}</Tooltip> : wrapped;
}

function Section({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className={styles.section}>
      <button
        type="button"
        className={styles.sectionHead}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className={styles.sectionHeadLabel}>
          <span className={styles.sectionTitleIcon}>{icon}</span>
          {title}
        </span>
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden className={styles.sectionChevron} data-open={open} />
      </button>
      {open ? <div className={styles.sectionBody}>{children}</div> : null}
    </section>
  );
}
