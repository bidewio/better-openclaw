import { useCallback, useEffect, useRef, useState } from "react";
import {
	type DeployPlan,
	type DeployResult,
	deployStack,
	fetchDeployPlan,
	fetchDeployServers,
	type PaasServer,
	testDeployConnection,
} from "@/lib/api-client";

export interface DeployProviderInfo {
	id: string;
	name: string;
	description: string;
	hosted?: boolean;
	placeholder: string;
	docsUrl: string;
	keyInstructions: string;
}

export const PROVIDERS = [
	{
		id: "dokploy",
		name: "Dokploy",
		description: "Self-hosted PaaS alternative to Heroku/Netlify",
		placeholder: "https://dokploy.example.com",
		docsUrl: "https://docs.dokploy.com/docs/api",
		keyInstructions: "Settings > Profile > API/CLI > Generate Token",
	},
	{
		id: "coolify",
		name: "Coolify",
		description: "Self-hosted PaaS alternative to Vercel",
		placeholder: "https://coolify.example.com",
		docsUrl: "https://coolify.io/docs/api-reference/authorization",
		keyInstructions: "Keys & Tokens > API tokens > Create (permission: *)",
	},
	{
		id: "agent37",
		name: "Agent37",
		description: "Hosted VM for the whole stack; paid",
		/** Hosted: one address, and deploying rents a machine. */
		hosted: true,
		placeholder: "",
		docsUrl: "https://www.agent37.com/dashboard/cloud/api-keys",
		keyInstructions:
			"Agent37 dashboard > Cloud > API keys. The workspace needs one top-up for VMs.",
	},
] as const satisfies readonly DeployProviderInfo[];

export type ProviderId = (typeof PROVIDERS)[number]["id"];
export type DeployPhase = "configure" | "testing" | "select-server" | "deploying" | "result";

const STORAGE_KEY_PREFIX = "openclaw-deploy-";

interface UseDeployProps {
	open: boolean;
	projectName: string;
	composeYaml: string;
	envContent: string;
	/** Generates every file of the stack; hosted providers run the full project. */
	generateFiles: () => Promise<Record<string, string>>;
}

export function useDeploy({
	open,
	projectName,
	composeYaml,
	envContent,
	generateFiles,
}: UseDeployProps) {
	const [selectedProvider, setSelectedProvider] = useState<string>("dokploy");
	const [instanceUrl, setInstanceUrl] = useState("");
	const [apiKey, setApiKey] = useState("");
	const [phase, setPhase] = useState<DeployPhase>("configure");
	const [testError, setTestError] = useState<string | null>(null);
	const [deployResult, setDeployResult] = useState<DeployResult | null>(null);
	const [showApiKey, setShowApiKey] = useState(false);
	const [servers, setServers] = useState<PaasServer[]>([]);
	const [selectedServerId, setSelectedServerId] = useState<string>("");
	const [loadingServers, setLoadingServers] = useState(false);

	/** Hosted providers: the price to accept, and the files it was made for. */
	const [plan, setPlan] = useState<DeployPlan | null>(null);
	/** Counts price requests and modal openings: only the latest answer counts. */
	const planRequest = useRef(0);
	const [projectFiles, setProjectFiles] = useState<Record<string, string> | null>(null);

	const provider: DeployProviderInfo =
		PROVIDERS.find((p) => p.id === selectedProvider) ?? PROVIDERS[0];

	const hosted = provider.hosted === true;

	// Load saved instance URL from localStorage (API key is NOT persisted for security)
	useEffect(() => {
		if (!open) return;
		const saved = localStorage.getItem(`${STORAGE_KEY_PREFIX}${selectedProvider}`);
		if (saved) {
			try {
				const parsed = JSON.parse(saved);
				setInstanceUrl(parsed.instanceUrl ?? "");
			} catch {
				// ignore
			}
		}
	}, [open, selectedProvider]);

	// Reset phase when modal opens
	useEffect(() => {
		planRequest.current++;
		if (open) {
			setPlan(null);
			setProjectFiles(null);
			setPhase("configure");
			setTestError(null);
			setDeployResult(null);
		}
	}, [open]);

	const saveCredentials = useCallback(() => {
		// Only persist instance URL — API key stays in memory only for security
		localStorage.setItem(
			`${STORAGE_KEY_PREFIX}${selectedProvider}`,
			JSON.stringify({ instanceUrl }),
		);
	}, [selectedProvider, instanceUrl]);

	const handleTestConnection = useCallback(async () => {
		if ((!hosted && !instanceUrl.trim()) || !apiKey.trim()) return;

		const request = ++planRequest.current;
		setTestError(null);
		setPhase("testing");

		try {
			if (hosted) {
				const files = await generateFiles();
				const nextPlan = await fetchDeployPlan({
					provider: selectedProvider,
					apiKey: apiKey.trim(),
					projectName,
					...splitFiles(files),
				});
				if (request !== planRequest.current) return;
				setProjectFiles(files);
				setPlan(nextPlan);
				setPhase("select-server");
				return;
			}

			const testResult = await testDeployConnection({
				provider: selectedProvider,
				instanceUrl: instanceUrl.trim(),
				apiKey: apiKey.trim(),
			});

			if (!testResult.ok) {
				setTestError(testResult.error ?? "Connection failed");
				setPhase("configure");
				return;
			}

			// Save credentials on successful test
			saveCredentials();

			// Fetch available servers
			setLoadingServers(true);
			try {
				const serverList = await fetchDeployServers({
					provider: selectedProvider,
					instanceUrl: instanceUrl.trim(),
					apiKey: apiKey.trim(),
				});
				setServers(serverList);
				setSelectedServerId(serverList.length > 0 ? serverList[0].id : "");
			} catch {
				setServers([]);
				setSelectedServerId("");
			}
			setLoadingServers(false);

			// Show server selection if servers are available, otherwise deploy directly
			setPhase("select-server");
		} catch (err) {
			if (request !== planRequest.current) return;
			setTestError(err instanceof Error ? err.message : "Connection test failed");
			setPhase("configure");
		}
	}, [selectedProvider, instanceUrl, apiKey, saveCredentials, hosted, generateFiles, projectName]);

	const handleDeploy = useCallback(async () => {
		setPhase("deploying");
		try {
			const result = await deployStack(
				hosted && projectFiles
					? {
							provider: selectedProvider,
							apiKey: apiKey.trim(),
							projectName,
							...splitFiles(projectFiles),
							// The Deploy button shows the price of a new machine.
							acceptCost: plan?.createsMachine === true,
							// The builder makes new secrets each time; databases keep the old ones.
							keepRemoteEnv: true,
						}
					: {
							provider: selectedProvider,
							instanceUrl: instanceUrl.trim(),
							apiKey: apiKey.trim(),
							projectName,
							composeYaml,
							envContent,
							serverId: selectedServerId || undefined,
						},
			);

			setDeployResult(result);
			setPhase("result");
		} catch (err) {
			setTestError(err instanceof Error ? err.message : "Deployment failed");
			setPhase("configure");
		}
	}, [
		selectedProvider,
		instanceUrl,
		apiKey,
		projectName,
		composeYaml,
		envContent,
		selectedServerId,
		hosted,
		projectFiles,
		plan,
	]);

	return {
		selectedProvider,
		setSelectedProvider,
		instanceUrl,
		setInstanceUrl,
		apiKey,
		setApiKey,
		phase,
		setPhase,
		testError,
		deployResult,
		showApiKey,
		setShowApiKey,
		servers,
		selectedServerId,
		setSelectedServerId,
		loadingServers,
		provider,
		plan,
		handleTestConnection,
		handleDeploy,
	};
}

function splitFiles(files: Record<string, string>) {
	// .env goes on its own; .env.example repeats its secrets.
	const { ".env": envContent = "", ".env.example": _example, ...projectFiles } = files;
	return { composeYaml: files["docker-compose.yml"] ?? "", envContent, projectFiles };
}
