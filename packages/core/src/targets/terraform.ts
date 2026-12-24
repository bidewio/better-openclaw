import { agentPrimaryPort } from "../ir/build.js";
import type { StackIR } from "../ir/types.js";
import type { VpsProvider } from "../types.js";
import { k8sName, releaseName } from "./kubernetes/index.js";
import { pickSizeTier } from "./vps.js";

/**
 * Terraform / OpenTofu target.
 *
 * `server/<provider>/` creates one server with a firewall and boots it with the
 * generated cloud-init.yml, the same user data the VPS scripts use.
 * `cluster/<provider>/` creates a managed Kubernetes cluster (DOKS or LKE) and
 * runs the chart's install.sh against it, so `.env` never enters Terraform's state.
 *
 * API tokens come from the providers' own environment variables, not variables.
 */

export type TerraformProvider = "hetzner" | "digitalocean" | "linode";
export const TERRAFORM_PROVIDERS: TerraformProvider[] = ["hetzner", "digitalocean", "linode"];

/** Provider pins. Minor-version ranges: fixes flow in, breaking changes don't. */
const PROVIDERS = {
	hcloud: { source: "hetznercloud/hcloud", version: "~> 1.72" },
	digitalocean: { source: "digitalocean/digitalocean", version: "~> 2.112" },
	linode: { source: "linode/linode", version: "~> 4.11" },
	local: { source: "hashicorp/local", version: "~> 2.5" },
} as const;

const TOKEN_ENV: Record<TerraformProvider, string> = {
	hetzner: "HCLOUD_TOKEN",
	digitalocean: "DIGITALOCEAN_TOKEN",
	linode: "LINODE_TOKEN",
};

export interface TerraformTargetOptions {
	provider?: VpsProvider;
	/** Whether the Kubernetes chart was generated alongside (adds the cluster module). */
	withCluster: boolean;
}

/** Ports opened to the internet: SSH, and the proxy's or the agent's. */
function publicPorts(ir: StackIR): number[] {
	return ir.proxy.type === "none" ? [22, agentPrimaryPort(ir)] : [22, 80, 443];
}

const hcl = (s: string) => JSON.stringify(s);

function versionsTf(providers: (keyof typeof PROVIDERS)[]): string {
	const blocks = providers
		.map(
			(p) =>
				`    ${p} = {\n      source  = ${hcl(PROVIDERS[p].source)}\n      version = ${hcl(PROVIDERS[p].version)}\n    }`,
		)
		.join("\n");
	return `terraform {
  required_version = ">= 1.6"
  required_providers {
${blocks}
  }
}
`;
}

function commonVariables(ir: StackIR): string {
	return `variable "name" {
  description = "Server name."
  type        = string
  default     = ${hcl(ir.projectName)}
}

variable "ssh_source_ranges" {
  description = "Addresses allowed to reach SSH (port 22). Narrow this to your own."
  type        = list(string)
  default     = ["0.0.0.0/0", "::/0"]
}
`;
}

/** cloud-init.yml sits at the project root, three levels up from server/<provider>/. */
const USER_DATA = `file("\${path.module}/../../../cloud-init.yml")`;

function hetznerServer(ir: StackIR): Record<string, string> {
	const size = pickSizeTier(ir.resources.estimatedMemoryMB);
	const rules = publicPorts(ir)
		.map(
			(p) => `  rule {
    direction  = "in"
    protocol   = "tcp"
    port       = "${p}"
    source_ips = ${p === 22 ? "var.ssh_source_ranges" : '["0.0.0.0/0", "::/0"]'}
  }`,
		)
		.join("\n\n");
	return {
		"versions.tf": versionsTf(["hcloud"]),
		"variables.tf": `${commonVariables(ir)}
variable "server_type" {
  description = "Server type. The default fits the stack's estimated memory (${ir.resources.estimatedMemoryMB} MB) plus the OS."
  type        = string
  default     = ${hcl(size.hetzner)}
}

variable "location" {
  description = "Location, e.g. nbg1, fsn1, hel1, ash, hil, sin."
  type        = string
  default     = "nbg1"
}

variable "image" {
  type    = string
  default = "ubuntu-24.04"
}

variable "ssh_keys" {
  description = "Names or IDs of SSH keys already in your Hetzner project."
  type        = list(string)
  default     = []
}
`,
		"main.tf": `provider "hcloud" {}

resource "hcloud_firewall" "stack" {
  name = "\${var.name}-firewall"

${rules}
}

resource "hcloud_server" "stack" {
  name         = var.name
  server_type  = var.server_type
  image        = var.image
  location     = var.location
  ssh_keys     = var.ssh_keys
  firewall_ids = [hcloud_firewall.stack.id]
  user_data    = ${USER_DATA}
}
`,
		"outputs.tf": `output "ip" {
  value = hcloud_server.stack.ipv4_address
}

output "agent_url" {
  value = "http://\${hcloud_server.stack.ipv4_address}:${agentPrimaryPort(ir)}"
}
`,
	};
}

function digitaloceanServer(ir: StackIR): Record<string, string> {
	const size = pickSizeTier(ir.resources.estimatedMemoryMB);
	const rules = publicPorts(ir)
		.map(
			(p) => `  inbound_rule {
    protocol         = "tcp"
    port_range       = "${p}"
    source_addresses = ${p === 22 ? "var.ssh_source_ranges" : '["0.0.0.0/0", "::/0"]'}
  }`,
		)
		.join("\n\n");
	return {
		"versions.tf": versionsTf(["digitalocean"]),
		"variables.tf": `${commonVariables(ir)}
variable "size" {
  description = "Droplet size. The default fits the stack's estimated memory (${ir.resources.estimatedMemoryMB} MB) plus the OS."
  type        = string
  default     = ${hcl(size.digitalocean)}
}

variable "region" {
  type    = string
  default = "nyc3"
}

variable "image" {
  type    = string
  default = "ubuntu-24-04-x64"
}

variable "ssh_keys" {
  description = "IDs or fingerprints of SSH keys already in your DigitalOcean account."
  type        = list(string)
  default     = []
}
`,
		"main.tf": `provider "digitalocean" {}

resource "digitalocean_droplet" "stack" {
  name      = var.name
  size      = var.size
  region    = var.region
  image     = var.image
  ssh_keys  = var.ssh_keys
  user_data = ${USER_DATA}
}

resource "digitalocean_firewall" "stack" {
  name        = "\${var.name}-firewall"
  droplet_ids = [digitalocean_droplet.stack.id]

${rules}

  outbound_rule {
    protocol              = "tcp"
    port_range            = "1-65535"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }

  outbound_rule {
    protocol              = "udp"
    port_range            = "1-65535"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }

  outbound_rule {
    protocol              = "icmp"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }
}
`,
		"outputs.tf": `output "ip" {
  value = digitalocean_droplet.stack.ipv4_address
}

output "agent_url" {
  value = "http://\${digitalocean_droplet.stack.ipv4_address}:${agentPrimaryPort(ir)}"
}
`,
	};
}

function linodeServer(ir: StackIR): Record<string, string> {
	const size = pickSizeTier(ir.resources.estimatedMemoryMB);
	const ports = publicPorts(ir);
	const open = ports.filter((p) => p !== 22).join(",");
	return {
		"versions.tf": versionsTf(["linode"]),
		"variables.tf": `${commonVariables(ir)}
variable "type" {
  description = "Linode plan. The default fits the stack's estimated memory (${ir.resources.estimatedMemoryMB} MB) plus the OS."
  type        = string
  default     = ${hcl(size.linode)}
}

variable "region" {
  type    = string
  default = "us-east"
}

variable "image" {
  description = "Must support cloud-init metadata (Linode's Ubuntu images do)."
  type        = string
  default     = "linode/ubuntu24.04"
}

variable "authorized_keys" {
  description = "Public SSH keys for root (the key text, not a file path)."
  type        = list(string)
  default     = []
}
`,
		"main.tf": `provider "linode" {}

resource "linode_instance" "stack" {
  label           = var.name
  region          = var.region
  type            = var.type
  image           = var.image
  authorized_keys = var.authorized_keys

  metadata {
    user_data = base64encode(${USER_DATA})
  }
}

resource "linode_firewall" "stack" {
  label           = "\${var.name}-firewall"
  inbound_policy  = "DROP"
  outbound_policy = "ACCEPT"
  linodes         = [linode_instance.stack.id]

  inbound {
    label    = "ssh"
    action   = "ACCEPT"
    protocol = "TCP"
    ports    = "22"
    ipv4     = [for r in var.ssh_source_ranges : r if !strcontains(r, ":")]
    ipv6     = [for r in var.ssh_source_ranges : r if strcontains(r, ":")]
  }

  inbound {
    label    = "stack"
    action   = "ACCEPT"
    protocol = "TCP"
    ports    = ${hcl(open)}
    ipv4     = ["0.0.0.0/0"]
    ipv6     = ["::/0"]
  }
}
`,
		"outputs.tf": `output "ip" {
  value = one(linode_instance.stack.ipv4)
}

output "agent_url" {
  value = "http://\${one(linode_instance.stack.ipv4)}:${agentPrimaryPort(ir)}"
}
`,
	};
}

/** Managed Kubernetes: the providers that offer it. Hetzner has none. */
export type ClusterProvider = "digitalocean" | "linode";
export const CLUSTER_PROVIDERS: ClusterProvider[] = ["digitalocean", "linode"];
const CLUSTER_PRODUCT: Record<ClusterProvider, string> = {
	digitalocean: "DigitalOcean Kubernetes (DOKS)",
	linode: "Linode Kubernetes Engine (LKE)",
};

interface ClusterParts {
	provider: keyof typeof PROVIDERS;
	region: string;
	nodeSize: string;
	versionHelp: string;
	/** Data sources and the cluster resource, named `<type>.stack`. */
	resources: string;
	/** Expressions for the cluster id and its raw kubeconfig. */
	id: string;
	kubeconfig: string;
}

function clusterParts(ir: StackIR, provider: ClusterProvider): ClusterParts {
	const size = pickSizeTier(ir.resources.estimatedMemoryMB);
	if (provider === "linode") {
		return {
			provider: "linode",
			region: "us-east",
			nodeSize: size.linode,
			versionHelp: 'Kubernetes minor version, e.g. \\"1.34\\". Empty: the first version LKE lists.',
			resources: `data "linode_lke_versions" "available" {}

resource "linode_lke_cluster" "stack" {
  label       = var.name
  region      = var.region
  k8s_version = coalesce(var.kubernetes_version, data.linode_lke_versions.available.versions[0].id)

  pool {
    type  = var.node_size
    count = var.node_count
  }
}`,
			id: "linode_lke_cluster.stack.id",
			kubeconfig: "base64decode(linode_lke_cluster.stack.kubeconfig)",
		};
	}
	return {
		provider: "digitalocean",
		region: "nyc3",
		nodeSize: size.digitalocean,
		versionHelp:
			'Newest available patch of this minor version, e.g. \\"1.34.\\". Empty: the newest.',
		resources: `data "digitalocean_kubernetes_versions" "available" {
  version_prefix = var.kubernetes_version
}

resource "digitalocean_kubernetes_cluster" "stack" {
  name         = var.name
  region       = var.region
  version      = data.digitalocean_kubernetes_versions.available.latest_version
  auto_upgrade = true

  node_pool {
    name       = "\${var.name}-pool"
    size       = var.node_size
    node_count = var.node_count
  }
}`,
		id: "digitalocean_kubernetes_cluster.stack.id",
		kubeconfig: "digitalocean_kubernetes_cluster.stack.kube_config[0].raw_config",
	};
}

/** A managed cluster, then the chart's install.sh with the new cluster's kubeconfig. */
function clusterModule(ir: StackIR, provider: ClusterProvider): Record<string, string> {
	const c = clusterParts(ir, provider);
	return {
		"versions.tf": versionsTf([c.provider, "local"]),
		"variables.tf": `variable "name" {
  description = "Cluster name."
  type        = string
  default     = ${hcl(ir.projectName)}
}

variable "region" {
  type    = string
  default = ${hcl(c.region)}
}

variable "node_size" {
  description = "Node size. The default fits the whole stack (${ir.resources.estimatedMemoryMB} MB estimated) on one node, plus system pods."
  type        = string
  default     = ${hcl(c.nodeSize)}
}

variable "node_count" {
  type    = number
  default = 1
}

variable "kubernetes_version" {
  description = "${c.versionHelp}"
  type        = string
  default     = ""
}

variable "gateway" {
  description = "Publish routes through a Gateway API controller. A new ${CLUSTER_PRODUCT[provider].replace(/ \(.*/, "")} cluster has none: install one (and its CRDs) first, and set gateway.domain and gateway.parentRefs in the chart's values."
  type        = bool
  default     = false
}

variable "install" {
  description = "Run ../../../kubernetes/install.sh against the cluster after it's created. Needs kubectl and Helm 3.14+ where Terraform runs."
  type        = bool
  default     = true
}
`,
		"main.tf": `provider "${c.provider}" {}

${c.resources}

# Written next to this module so kubectl and helm can use it; kept out of git.
resource "local_sensitive_file" "kubeconfig" {
  filename        = "\${path.module}/kubeconfig"
  content         = ${c.kubeconfig}
  file_permission = "0600"
}

# The chart's own installer: it reads ../.env at run time, so secrets never
# enter Terraform's state. Runs again when the cluster is replaced; after
# changing .env, run kubernetes/install.sh yourself (KUBECONFIG=<this>/kubeconfig).
resource "terraform_data" "install" {
  count            = var.install ? 1 : 0
  triggers_replace = [${c.id}]

  provisioner "local-exec" {
    command = "bash \${path.module}/../../../kubernetes/install.sh --set gateway.enabled=\${var.gateway}"
    environment = {
      KUBECONFIG = abspath(local_sensitive_file.kubeconfig.filename)
    }
  }
}
`,
		"outputs.tf": `output "cluster_id" {
  value = ${c.id}
}

output "kubeconfig_path" {
  value = abspath(local_sensitive_file.kubeconfig.filename)
}
`,
	};
}

const GITIGNORE = `# State can hold secrets (see README): keep it out of git.
.terraform/
*.tfstate
*.tfstate.*
*.tfvars
!*.tfvars.example
crash.log
kubeconfig
`;

function readme(
	ir: StackIR,
	providers: TerraformProvider[],
	clusters: ClusterProvider[],
	withChart: boolean,
): string {
	const size = pickSizeTier(ir.resources.estimatedMemoryMB);
	const def: Record<TerraformProvider, string> = {
		hetzner: size.hetzner,
		digitalocean: size.digitalocean,
		linode: size.linode,
	};
	return [
		`# ${ir.projectName} with Terraform or OpenTofu`,
		"",
		"Works with OpenTofu 1.6+ (`tofu`) and Terraform 1.6+ (`terraform`); the commands are the same.",
		"",
		"## One server",
		"",
		"Creates a server with a firewall and boots it with `../cloud-init.yml`, which installs Docker and starts the stack, as the scripts in `scripts/deploy/` do.",
		"",
		"| Module | Token | Default size |",
		"|---|---|---|",
		...providers.map((p) => `| \`server/${p}/\` | \`${TOKEN_ENV[p]}\` | ${def[p]} |`),
		"",
		"```bash",
		`cd server/${providers[0]}`,
		`export ${TOKEN_ENV[providers[0] ?? "hetzner"]}=...`,
		"tofu init",
		"tofu apply                     # -var ssh_keys='[\"my-key\"]' to log in with your key",
		"tofu output agent_url",
		"```",
		"",
		`Open to the internet: ${publicPorts(ir)
			.map((p) => (p === 22 ? "22 (SSH, narrow it with `ssh_source_ranges`)" : String(p)))
			.join(", ")}.`,
		"",
		...(clusters.length
			? [
					"## Kubernetes",
					"",
					"Each `cluster/<provider>/` module creates a managed cluster, writes its kubeconfig next to the module, and runs `../kubernetes/install.sh` against it. The installer reads `../.env` when it runs, so your secrets stay out of Terraform's state. It needs `kubectl` and Helm 3.14+ on the machine running Terraform (or set `install=false` and run it yourself).",
					"",
					"| Module | Service | Token | Default node |",
					"|---|---|---|---|",
					...clusters.map(
						(p) =>
							`| \`cluster/${p}/\` | ${CLUSTER_PRODUCT[p]} | \`${TOKEN_ENV[p]}\` | ${def[p]} |`,
					),
					"",
					"```bash",
					`cd cluster/${clusters[0]}`,
					`export ${TOKEN_ENV[clusters[0] ?? "digitalocean"]}=...`,
					"tofu init && tofu apply",
					`KUBECONFIG=$(tofu output -raw kubeconfig_path) kubectl -n ${k8sName(ir.projectName)} get pods`,
					"```",
					"",
					`After changing \`../.env\`, run \`../kubernetes/install.sh\` again with that \`KUBECONFIG\` (release \`${releaseName(k8sName(ir.projectName))}\`). Terraform reruns the installer only when it replaces the cluster.`,
					"",
					"Routes are off on a new cluster, which has no Gateway API controller. Reach the agent with `kubectl port-forward`, or install a controller and apply with `-var gateway=true`.",
					"",
				]
			: []),
		...(withChart && providers.includes("hetzner")
			? [
					...(clusters.length ? [] : ["## Kubernetes", ""]),
					"Hetzner has no managed Kubernetes, so there's no `cluster/hetzner/`: use `server/hetzner/`, or run `../kubernetes/install.sh` against a cluster you run there.",
					"",
				]
			: []),
		"## State holds secrets",
		"",
		"The server's user data (`cloud-init.yml`) carries your `.env`, and some providers keep user data in the state. The cluster module keeps the kubeconfig in state. Keep state local or in an encrypted backend (OpenTofu can encrypt state itself); `.gitignore` here keeps it out of git.",
		"",
		"Destroy with `tofu destroy` in the same directory. Volumes and data on the server go with it.",
		"",
	].join("\n");
}

/** Emit the Terraform modules. Paths are relative to the project root. */
export function generateTerraformTarget(
	ir: StackIR,
	opts: TerraformTargetOptions,
): Record<string, string> {
	const providers =
		opts.provider && opts.provider !== "ssh"
			? [opts.provider as TerraformProvider]
			: TERRAFORM_PROVIDERS;
	const build: Record<TerraformProvider, (ir: StackIR) => Record<string, string>> = {
		hetzner: hetznerServer,
		digitalocean: digitaloceanServer,
		linode: linodeServer,
	};
	const files: Record<string, string> = {};
	for (const p of providers) {
		for (const [name, content] of Object.entries(build[p](ir))) {
			files[`terraform/server/${p}/${name}`] = content;
		}
	}
	const clusters = opts.withCluster ? CLUSTER_PROVIDERS.filter((p) => providers.includes(p)) : [];
	for (const p of clusters) {
		for (const [name, content] of Object.entries(clusterModule(ir, p))) {
			files[`terraform/cluster/${p}/${name}`] = content;
		}
	}
	files["terraform/.gitignore"] = GITIGNORE;
	files["terraform/README.md"] = readme(ir, providers, clusters, opts.withCluster);
	return files;
}
