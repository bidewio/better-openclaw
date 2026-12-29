// ─── Addon Stack (Clawexa) ──────────────────────────────────────────────────
export { generateAddonStack, isAddonAgent, updateAddonStack } from "./addon-stack.js";
// ─── Core Engines ───────────────────────────────────────────────────────────
export {
	partitionBareMetal,
	platformToNativePlatform,
	resolvedWithOnlyServices,
} from "./bare-metal-partition.js";
export type { ComposeResult } from "./composer.js";
export {
	buildCompanionService,
	buildPostgresSetup,
	compose,
	composeMultiFile,
	quotedStr,
	YAML_OPTIONS,
} from "./composer.js";
// ─── PaaS Deployers ─────────────────────────────────────────────────────────
export type {
	DeployInput as PaasDeployInput,
	DeployPlan,
	DeployResult as PaasDeployResult,
	DeployStep as PaasDeployStep,
	DeployTarget as PaasDeployTarget,
	DeployUrl,
	PaasDeployer,
	PaasServer,
} from "./deployers/index.js";
export {
	CoolifyDeployer,
	DokployDeployer,
	deployerRegistry,
	getAvailableDeployers,
	getDeployer,
	localMountSources,
} from "./deployers/index.js";
export {
	type AgentEnvironment,
	AgentEnvironmentSchema,
	type EnvCheck,
	type EnvironmentManifest,
	type EnvStep,
	type EnvTask,
	generateEnvironmentFiles,
	getAllEnvironments,
	getEnvironmentById,
} from "./environments/index.js";
// ─── Errors ─────────────────────────────────────────────────────────────────
export { StackConfigError, ValidationError } from "./errors.js";
// ─── Agent Frameworks ───────────────────────────────────────────────────────
export type {
	AgentFrameworkDefinition,
	AgentFrameworkId,
} from "./frameworks/index.js";
export {
	getAllFrameworks,
	getCompanionFrameworks,
	getFrameworkById,
	getPrimaryFrameworks,
	registerFramework,
} from "./frameworks/index.js";
export { generate, generateServicesDoc, keepEnvValues } from "./generate.js";
export { generateCaddyfile } from "./generators/caddy.js";
export { generateClaudeMd } from "./generators/claude-md.js";
export { generateCloneScripts } from "./generators/clone-repos.js";
export type { EnvVarGroup } from "./generators/env.js";
export { generateEnvFiles, getStructuredEnvVars } from "./generators/env.js";
export type { ExternalSkillSource } from "./generators/external-skills.js";
export {
	generateExternalSkillsInstaller,
	getExternalSkillSources,
} from "./generators/external-skills.js";
export {
	generateGrafanaConfig,
	generateGrafanaDashboard,
} from "./generators/grafana.js";
export { generateHealthCheck } from "./generators/health-check.js";
export { generateN8nWorkflows } from "./generators/n8n-workflows.js";
export { generateNemoClaw } from "./generators/nemoclaw.js";
export {
	generatePostgresInit,
	getDbRequirements,
} from "./generators/postgres-init.js";
export { generatePrometheusConfig } from "./generators/prometheus.js";
export { generateReadme } from "./generators/readme.js";
export { generateScripts } from "./generators/scripts.js";
export { generateSkillFiles } from "./generators/skills.js";
export type {
	StackManifest,
	StackManifestService,
	StackManifestSkill,
} from "./generators/stack-manifest.js";
export { generateStackManifest } from "./generators/stack-manifest.js";
export { addonStackHash } from "./integrity/addon-hash.js";
export { canonicalJson, sha256 } from "./integrity/hash.js";
export type {
	FileDrift,
	LockedService,
	LockfileVerification,
	StackLockfile,
} from "./integrity/lockfile.js";
export {
	buildLockfile,
	diffFileHashes,
	envKeysOf,
	hashFiles,
	imageRefOf,
	LOCKFILE_NAME,
	LOCKFILE_VERSION,
	normalizeForHash,
	parseLockfile,
	registryHash,
	serializeLockfile,
	stackHashOf,
	verifyLockfile,
} from "./integrity/lockfile.js";
export type { StackPolicy, StackPolicyInput } from "./integrity/policy.js";
export {
	evaluatePolicy,
	POLICY_FILE_NAMES,
	parsePolicy,
	qualifyImage,
	STRICT_POLICY_TEMPLATE,
	StackPolicySchema,
} from "./integrity/policy.js";
export type {
	LedgerEntry,
	LedgerVerification,
	PolicyOutcome,
	ProvenancePredicate,
	ProvenanceStatement,
	StackAction,
} from "./integrity/provenance.js";
export {
	buildProvenanceStatement,
	GENESIS,
	IN_TOTO_STATEMENT_TYPE,
	LEDGER_PATH,
	ledgerToCsv,
	nextLedgerEntry,
	PROVENANCE_PREDICATE_TYPE,
	parseLedger,
	serializeLedgerEntry,
	verifyLedger,
} from "./integrity/provenance.js";
export { agentPrimaryPort, buildStackIR, expandDefaults, parseComposePort } from "./ir/build.js";
export type {
	IrAgent,
	IrEnvVar,
	IrHealthCheck,
	IrPort,
	IrService,
	StackIR,
} from "./ir/types.js";
export { STACK_IR_VERSION } from "./ir/types.js";
export type {
	LogLevel,
	LogSink,
	LogSource,
	OperationCategory,
	OperationOutcome,
	OperationStep,
	OperationsLogEntry,
	OperationsLoggerOptions,
} from "./logger/index.js";
// ─── Operations Logger ─────────────────────────────────────────────────────
// Note: FileSink is excluded from the barrel export because it depends on
// Node.js `fs` and breaks browser/edge bundlers (e.g. Next.js webpack).
// Import it directly: import { FileSink } from "@better-openclaw/core/logger/sinks/file-sink"
export {
	CallbackSink,
	ConsoleSink,
	OperationsLogger,
	StepTracker,
} from "./logger/index.js";
// ─── Config Migrations ──────────────────────────────────────────────────────
export {
	CURRENT_CONFIG_VERSION,
	migrateConfig,
	needsMigration,
} from "./migrations.js";
// ─── Port Scanner ───────────────────────────────────────────────────────────
export type { PortConflict } from "./port-scanner.js";
export { formatPortConflicts, scanPortConflicts } from "./port-scanner.js";
// ─── Presets ────────────────────────────────────────────────────────────────
export {
	getAllPresets,
	getPresetById,
	presetRegistry,
} from "./presets/registry.js";
export { resolve } from "./resolver.js";
export {
	AddedDependencySchema,
	AddonStackInputSchema,
	AddonStackResultSchema,
	AddonStackUpdateInputSchema,
	AddonStackUpdateResultSchema,
	AgentFrameworkSchema,
	ApiErrorSchema,
	BuildContextSchema,
	ComposeOptionsSchema,
	DeploymentTargetSchema,
	DeploymentTypeSchema,
	DeploySchema,
	DeployTargetSchema,
	EnvQuirkFixSchema,
	EnvQuirkSchema,
	EnvVariableSchema,
	ErrorSchema,
	GenerationInputSchema,
	GitSourceSchema,
	HealthCheckSchema,
	MaturitySchema,
	NativePlatformSchema,
	NativeRecipeSchema,
	OpenclawImageVariantSchema,
	OpenclawInstallMethodSchema,
	OutputFormatSchema,
	PlatformSchema,
	PortMappingSchema,
	PresetSchema,
	ProxyRouteSchema,
	ProxyTypeSchema,
	ResolvedServiceSchema,
	ResolverOutputSchema,
	ResourceLimitsSchema,
	RestartPolicySchema,
	SandboxProviderSchema,
	ServiceCategorySchema,
	ServiceDefinitionSchema,
	SkillBindingSchema,
	SkillPackSchema,
	SkippedServiceReasonSchema,
	SkippedServiceSchema,
	ValidateRequestSchema,
	ValidateResponseSchema,
	VolumeMappingSchema,
	VpsProviderSchema,
	WarningSchema,
} from "./schema.js";
// ─── Service Registry ───────────────────────────────────────────────────────
export {
	getAllServices,
	getServiceById,
	getServicesByCategory,
	serviceRegistry,
} from "./services/registry.js";
export type { SupportTier } from "./services/support.js";
export { getCoreServiceIds, getSupportTier } from "./services/support.js";
// ─── Hermes Skill Converter ────────────────────────────────────────────────
export type { HermesSkill, OpenClawSkill } from "./skills/hermes-converter.js";
export {
	hermesToOpenClaw,
	openClawToHermes,
	serializeHermesSkill,
	serializeOpenClawSkill,
} from "./skills/hermes-converter.js";
// ─── Skill Packs ────────────────────────────────────────────────────────────
export {
	getAllSkillPacks,
	getCompatibleSkillPacks,
	getSkillPackById,
	skillPackRegistry,
} from "./skills/registry.js";
// ─── Skill Manifest ─────────────────────────────────────────────────────────
export type { SkillManifestEntry } from "./skills/skill-manifest.js";
export {
	getAllManifestSkills,
	getManifestSkillById,
	getManifestSkillCount,
} from "./skills/skill-manifest.js";
export type { SandboxKind, SandboxProviderDef } from "./targets/sandbox/index.js";
export {
	generateSandboxTarget,
	getSandboxProviders,
	UNSUPPORTED_SANDBOXES,
} from "./targets/sandbox/index.js";
export { generateVpsTarget, pickSizeTier } from "./targets/vps.js";
// ─── Analytics ─────────────────────────────────────────────────────────────
export type { AnalyticsPayload } from "./track-analytics.js";
export { analyticsDisabled, buildAnalyticsPayload, trackAnalytics } from "./track-analytics.js";
// ─── Types ──────────────────────────────────────────────────────────────────
export type {
	AddedDependency,
	AddonStackInput,
	AddonStackResult,
	AddonStackUpdateInput,
	AddonStackUpdateResult,
	AgentFramework,
	AiProvider,
	ApiError,
	BuildContext,
	CategoryInfo,
	ComposeOptions,
	Deploy,
	DeploymentTarget,
	DeploymentType,
	DeployTarget,
	EnvQuirk,
	EnvQuirkFix,
	EnvVariable,
	GeneratedFiles,
	GenerationInput,
	GenerationMetadata,
	GenerationResult,
	GitSource,
	GsdRuntime,
	HealthCheck,
	Maturity,
	NativePlatform,
	NativeRecipe,
	OpenclawImageVariant,
	OpenclawInstallMethod,
	OutputFormat,
	Platform,
	PortMapping,
	Preset,
	ProxyRoute,
	ProxyType,
	ResolvedService,
	ResolverError,
	ResolverInput,
	ResolverOutput,
	ResourceLimits,
	RestartPolicy,
	SandboxProvider,
	ServiceCategory,
	ServiceDefinition,
	SkillBinding,
	SkillPack,
	SkippedService,
	ValidateRequest,
	ValidateResponse,
	VolumeMapping,
	VpsProvider,
	Warning,
} from "./types.js";
export { SERVICE_CATEGORIES } from "./types.js";
export { validate } from "./validator.js";
export { CORE_VERSION } from "./version.js";
// ─── Version Manager ────────────────────────────────────────────────────────
export {
	checkCompatibility,
	getImageReference,
	getImageTag,
	pinImageTags,
} from "./version-manager.js";
