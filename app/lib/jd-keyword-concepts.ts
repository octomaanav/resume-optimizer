/**
 * Turns the flat allowlist into *concepts*: one display label plus every
 * spelling that means the same thing.
 *
 * Both halves of a match depend on this. A JD that says "K8s" and a profile
 * that says "Kubernetes" must count as covered, and a JD that uses both
 * spellings must count the skill once.
 */
import { JD_KEYWORD_ALLOWLIST, JD_KEYWORD_SOFT_TERMS } from "./jd-keyword-allowlist";
import {
  MAJOR_ALIAS_GROUPS,
  MAJOR_LABELS,
  MAJOR_PROPER_NOUNS,
  MAJOR_SPECIAL,
} from "./jd-keyword-majors";

export type KeywordConcept = {
  /** Properly cased label shown to the user. */
  label: string;
  /** Lower-cased spellings, for exact comparison with a listed skill. */
  aliases: string[];
  patterns: RegExp[];
  soft: boolean;
};

/** First entry is the label. Spelling variants only, never "X implies Y". */
const ALIAS_GROUPS: string[][] = [
  ["JavaScript", "js", "ecmascript", "es6"],
  ["TypeScript"],
  ["Go", "golang"],
  ["C#", "csharp", "c sharp"],
  ["Node.js", "nodejs", "node"],
  ["Next.js", "nextjs"],
  ["React", "react.js", "reactjs"],
  ["Vue", "vue.js", "vuejs"],
  ["Angular", "angularjs", "angular.js"],
  ["Ember", "ember.js"],
  ["Express", "express.js", "expressjs"],
  ["Tailwind CSS", "tailwind", "tailwindcss"],
  ["HTML", "html5"],
  ["CSS", "css3"],
  ["Sass", "scss"],
  [".NET", "dotnet", ".net core", "dotnet core", "asp.net", "aspnet"],
  ["Ruby on Rails", "rails"],
  ["Spring Boot", "springboot"],
  ["REST APIs", "rest", "restful", "rest api", "restful api", "restful web services"],
  ["APIs", "api", "apis"],
  ["Protocol Buffers", "protobuf"],
  ["OpenAPI", "swagger"],
  ["WebSockets", "websocket", "websockets"],
  ["OAuth", "oauth2", "oauth 2.0"],
  ["OpenID Connect", "oidc"],
  ["PyTorch", "torch"],
  ["scikit-learn", "sklearn", "scikit learn"],
  ["Weights & Biases", "wandb"],
  ["Machine learning", "ml"],
  ["Artificial intelligence", "ai"],
  ["Generative AI", "genai", "gen ai"],
  ["Neural networks", "neural network"],
  ["NLP", "natural language processing"],
  ["LLMs", "llm", "large language models"],
  ["RAG", "retrieval augmented generation"],
  ["Text to speech", "tts"],
  ["Speech recognition", "asr"],
  ["Vector databases", "vector database", "vector db"],
  ["Embeddings", "embedding"],
  ["Reinforcement learning", "rlhf"],
  ["Diffusion models", "stable diffusion"],
  ["Apache Spark", "spark", "pyspark"],
  ["Apache Kafka", "kafka"],
  ["Apache Flink", "flink"],
  ["Apache Airflow", "airflow"],
  ["Apache Hive", "hive"],
  ["Apache Druid", "druid"],
  ["Apache Pulsar", "pulsar"],
  ["Apache NiFi", "nifi"],
  ["Change data capture", "cdc"],
  ["Kubernetes", "k8s"],
  ["AWS", "amazon web services"],
  ["AWS Lambda", "lambda"],
  ["Google Cloud", "gcp", "google cloud platform"],
  ["GKE", "google kubernetes engine"],
  ["AKS", "azure kubernetes service"],
  ["Azure", "microsoft azure"],
  ["Flux", "fluxcd"],
  ["Argo CD", "argocd"],
  ["OpenTelemetry", "otel"],
  ["PostgreSQL", "postgres", "psql"],
  ["SQL Server", "microsoft sql server", "mssql", "ms sql"],
  ["MongoDB", "mongo"],
  ["CockroachDB", "cockroach"],
  ["Elasticsearch", "elastic search"],
  ["CI/CD", "cicd", "continuous integration", "continuous delivery", "continuous deployment"],
  ["Full-stack", "fullstack", "full stack"],
  ["Back-end", "backend", "back end"],
  ["Front-end", "frontend", "front end"],
  ["End-to-end testing", "e2e", "e2e testing", "end to end test"],
  ["Low latency", "low-latency"],
  ["Real-time", "realtime", "near real-time"],
  ["Domain-driven design", "ddd"],
  ["Test-driven development", "tdd"],
  ["Behavior-driven development", "bdd"],
  ["Site reliability", "sre"],
  ["Serverless", "faas"],
  ["Microservices", "microservice", "micro services"],
  ["Object-oriented programming", "oop", "object-oriented design", "object oriented"],
  ["Infrastructure as code", "iac"],
  ["Accessibility", "accessible", "a11y", "wcag"],
  ["Automated testing", "test automation", "automated tests"],
  ["Unit testing", "unit test"],
  ["Integration testing", "integration test"],
  ["HashiCorp Vault", "vault"],
  ["SOC 2", "soc2"],
  ["ROS", "robot operating system"],
  ["ROS 2", "ros2"],
  ["RISC-V", "riscv"],
  ["WebAssembly", "wasm"],
  ["Mathematics", "maths"],
  ["Cross-functional collaboration", "cross functional"],
  ["Mentorship", "mentoring"],
  ["Smart contracts", "smart contract"],
  ["DeFi", "decentralized finance"],
  ["DEX", "decentralized exchange"],
  ["AMM", "automated market maker"],
  ["Rollups", "rollup", "optimistic rollup", "zk-rollup"],
  ["CTF", "capture the flag"],
  ["Open source", "open-source"],
  ["HTTP/2", "http2"],
  ["HTTP/3", "http3"],
  ["TLS", "ssl"],
  ["Load balancing", "load balancer"],
  ["TS/SCI", "ts sci"],
  ["Security clearance", "secret clearance"],
  ["PhD", "ph.d", "ph.d."],
  ["PCI DSS", "pci", "pci-dss"],
  ["Double-entry accounting", "double-entry"],
  ["Git"],
  ["A/B testing", "ab testing"],
  ["Data pipelines", "data pipeline"],
  ["Data warehousing", "data warehouse"],
  ["Data modeling", "data modelling"],
  ["Excel", "microsoft excel", "ms excel"],
  ["GPU programming", "gpu"],
  ["Assembly", "assembly language"],
  ...MAJOR_ALIAS_GROUPS.map((g) => [...g]),
];

/** Labels that capitalising the first letter would get wrong. */
const LABELS = [
  "GitHub", "GitHub Actions", "GitLab", "GitLab CI", "GraphQL", "gRPC", "iOS", "MySQL", "MariaDB", "SQLite",
  "NoSQL", "DynamoDB", "BigQuery", "InfluxDB", "TimescaleDB", "RethinkDB", "ArangoDB", "ClickHouse", "ElastiCache",
  "NestJS", "FastAPI", "jQuery", "RxJS", "MobX", "ESLint", "esbuild", "htmx", "React Native", "React Query",
  "Apollo Client", "Apollo Server", "Chakra UI", "Material-UI", "Testing Library", "Socket.IO", "SignalR", "ZeroMQ",
  "RabbitMQ", "ActiveMQ", "CherryPy", "Entity Framework", "TensorFlow", "TensorRT", "cuDNN", "NumPy", "SciPy",
  "OpenCV", "XGBoost", "LightGBM", "CatBoost", "Spark ML", "MLflow", "MLOps", "LoRA", "LangChain", "OpenGL", "OpenCL",
  "DirectX", "WebGL", "WebGPU", "SwiftUI", "UIKit", "Jetpack Compose", "Kotlin Multiplatform", "FreeRTOS", "EtherCAT",
  "MoveIt", "RViz", "NVIDIA Isaac", "Raspberry Pi", "Bare metal", "CAN bus", "SystemVerilog", "Objective-C",
  "PowerShell", "CircleCI", "SaltStack", "Azure DevOps", "Azure Functions", "Azure SQL", "Cosmos DB", "CloudFront",
  "CloudWatch", "Route53", "API Gateway", "Cloud Run", "Cloud Functions", "Vertex AI", "AWS Glue", "AWS Batch", "X-Ray",
  "New Relic", "OpenSearch", "HAProxy", "Windows Server", "Red Hat", "CentOS", "PlanetScale", "TCP/IP", "IPsec", "eBPF",
  "Power BI", "AI agents", "CS fundamentals", "CAP theorem", "DevOps", "GitOps", "WordPress", "Active Directory",
  "Auth0", "Bayesian", "FIX protocol", "SWIFT network", "kdb+", "Q language", "ERC-20", "ERC-721", "ethers.js",
  "web3.js", "The Graph", "dbt", "ksqlDB", "Delta Lake", "Apache Beam", "Apache Storm", "Apache Samza", "Apache Camel",
  "Vue", "Koa", "Ray", "Nim", "Zig", "JAX", "Keras", "PCI DSS", "Step Functions", "VHDL", "FPGA", "RTOS", "SLAM",
  "LSTM", "CUDA", "ONNX", "PEFT", "SAML", "LDAP", "SAST", "DAST", "OWASP", "SIEM", "SOAP", "MQTT", "NATS", "CQRS",
  "ACID", "COBOL", "MATLAB", "HLSL", "GLSL", "SIMD", "STM32", "GNSS", "ADAS", "V2X", "HIPAA", "GDPR", "IPFS", "QUIC",
  "BGP", "OSPF", "DPDK", "IBAN", "Solidity", "NGINX", "LiDAR", "RSpec", "FluxCD", "Arm",
  ...MAJOR_LABELS,
];

/**
 * Product names that are also everyday words. Matched with their capital so
 * "we iterate in spring" or "storybook-like examples" can't produce a hit.
 */
const PROPER_NOUNS = new Set([
  "rust", "swift", "ruby", "dart", "julia", "scala", "apex", "groovy", "shell", "elixir", "bash", "perl",
  "react", "angular", "svelte", "ember", "babel", "prettier", "bootstrap", "recoil", "karma", "jasmine", "mocha", "enzyme",
  "storybook", "cypress", "jest", "express", "flask", "tornado", "celery", "spring", "rails", "sinatra",
  "akka", "thrift", "soap", "torch", "pillow", "transformers", "spark", "hive", "presto", "luigi", "prefect", "iceberg",
  "pulsar", "druid", "helm", "consul", "nomad", "chef", "puppet", "flux", "spinnaker", "loki", "tempo", "jaeger", "lambda",
  "athena", "aurora", "envoy", "alpine", "oracle", "cassandra", "neon", "cockroach", "raft", "vault", "electron", "flutter",
  "ionic", "cordova", "capacitor", "zephyr", "cortex", "gazebo", "vulkan", "stripe", "foundry", "excel", "node", "acid",
  "saml", "slam", "hip", "relay", "mongo", "splunk", "looker", "postman", "fastly", "jit",
  ...MAJOR_PROPER_NOUNS,
]);

/**
 * Terms too ambiguous for a generic rule. Each pattern is case-sensitive and
 * still gets the usual token boundaries.
 */
const SPECIAL: Record<string, readonly string[]> = {
  // Not "Go-to-market", "Go above and beyond", "Go to".
  go: ["Go(?!-(?!based|lang))(?!\\s+(?:to|above|beyond|the|for|through|out|on|ahead|live|further|into|deep|big|where|from|after|beyond|home)\\b)"],
  // Not a middle initial ("Robert R. Smith").
  r: ["R(?!\\.\\s?[A-Z])"],
  // Only where it is clearly the language rather than a list letter or grade.
  c: [
    "C(?=\\s*(?:/|,|,?\\s+and|,?\\s+or)\\s*C(?:\\+\\+|#))",
    "(?<=C(?:\\+\\+|#)\\s*(?:/|,|,?\\s+and|,?\\s+or)\\s*)C(?!\\+|#)",
    "(?:Embedded|embedded|ANSI|in) C(?=\\s*(?:,|\\.|;|\\)|/|$|and\\b|or\\b|programming))",
    "C (?:programming|language|code|developer)",
  ],
  rest: ["REST", "RESTful", "Restful"],
  less: ["LESS", "Less(?=\\s*(?:/|,|and|or)\\s*(?:CSS|Sass|SASS|SCSS|Stylus))", "(?<=(?:CSS|Sass|SASS|SCSS)\\s*(?:/|,|and|or|,\\s*(?:and|or))\\s*)Less"],
  express: ["Express(?!\\s+(?:interest|your|yourself|ideas|an|the|a|complex|and|Scripts|Entry)\\b)"],
  excel: ["Excel(?!\\s+(?:in|at|as|under|with|when|both|and)\\b)"],
  swift: ["Swift(?!\\s+(?:and|response|action|resolution|decision|turnaround))"],
  js: ["JS"],
  node: ["Node(?!\\s+(?:operator|count|group|pool|failure))"],
  ai: ["AI"],
  arm: ["ARM", "Arm"],
  accessible: ["[Aa]ccessible(?=\\s+(?:interface|UI|web|component|design|frontend|front-end|product|experience|app|user|HTML|markup))"],
  lambda: ["Lambdas?(?!\\s+(?:function|calculus|expression))", "Lambda functions?"],
  ...MAJOR_SPECIAL,
};

const SOFT_EXTRA = new Set(["apis", "back-end", "front-end", "artificial intelligence"]);

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const LEFT = "(?<![A-Za-z0-9+#&])";
const RIGHT = "(?![A-Za-z0-9+#&])";

/** Same term, any of the separators people actually type. */
function body(term: string): string {
  let out = escapeRegex(term)
    .replace(/(?:\s|-)+/g, "[\\s\\u2010-\\u2015-]+")
    .replace(/\//g, "\\s*/\\s*")
    // "Node.js", "Node JS", "NodeJS"
    .replace(/(\w)\\\.(js|io)$/i, "$1[.\\s]?$2");
  // Tolerate the plural either way on phrases: "REST API(s)", "data pipeline(s)".
  if (/\s|-/.test(term) && /[a-z]$/i.test(term) && !/ss$/i.test(term)) {
    out = `${out.replace(/s$/i, "")}s?`;
  }
  return out;
}

function compile(source: string, insensitive: boolean): RegExp {
  return new RegExp(`${LEFT}(?:${source})${RIGHT}`, insensitive ? "gi" : "g");
}

function patternsFor(alias: string, label: string): RegExp[] {
  const special = SPECIAL[alias];
  if (special) return special.map((s) => compile(s, false));

  // Short acronyms: upper-case, or exactly as the product spells itself
  // (iOS, dbt, PhD), with an optional plural (LLMs, GANs).
  if (alias.length <= 3 && !/[+#./\d]/.test(alias)) {
    const spellings = new Set([alias.toUpperCase()]);
    const display = LABEL_BY_KEY.get(alias) ?? (key(label) === alias ? label : undefined);
    if (display) spellings.add(display);
    return [compile(`(?:${[...spellings].map(escapeRegex).join("|")})s?`, false)];
  }
  if (PROPER_NOUNS.has(alias)) {
    const cap = alias[0].toUpperCase() + alias.slice(1);
    return [compile(`${escapeRegex(cap)}|${escapeRegex(alias.toUpperCase())}`, false)];
  }
  return [compile(body(alias), true)];
}

const LABEL_BY_KEY = new Map(LABELS.map((l) => [key(l), l]));

function defaultLabel(term: string): string {
  const known = LABEL_BY_KEY.get(key(term));
  if (known) return known;
  if (term.length <= 3) return term.toUpperCase();
  return term[0].toUpperCase() + term.slice(1);
}

function buildConcepts(): KeywordConcept[] {
  const byAlias = new Map<string, { label: string; aliases: Set<string> }>();
  const groups: { label: string; aliases: Set<string> }[] = [];

  for (const group of ALIAS_GROUPS) {
    const entry = { label: group[0], aliases: new Set(group.map(key)) };
    groups.push(entry);
    for (const alias of entry.aliases) byAlias.set(alias, entry);
  }
  for (const term of JD_KEYWORD_ALLOWLIST) {
    const k = key(term);
    if (byAlias.has(k)) continue;
    const entry = { label: defaultLabel(term), aliases: new Set([k]) };
    groups.push(entry);
    byAlias.set(k, entry);
  }

  return groups.map(({ label, aliases }) => ({
    label,
    aliases: [...aliases],
    patterns: [...aliases].flatMap((a) => patternsFor(a, label)),
    soft: SOFT_EXTRA.has(key(label)) || JD_KEYWORD_SOFT_TERMS.has(key(label)),
  }));
}

export const KEYWORD_CONCEPTS: readonly KeywordConcept[] = buildConcepts();

const CONCEPT_BY_NAME = new Map(
  KEYWORD_CONCEPTS.flatMap((c) => [key(c.label), ...c.aliases].map((name) => [name, c] as const)),
);

/** The concept a label or any of its spellings refers to. */
export function findConcept(term: string): KeywordConcept | undefined {
  return CONCEPT_BY_NAME.get(key(term));
}
