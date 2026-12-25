-- CreateTable
CREATE TABLE "StudioPluginConfig" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "configVersion" INTEGER NOT NULL DEFAULT 1,
    "defaultActiveAgent" TEXT NOT NULL DEFAULT '',
    "defaultUserName" TEXT NOT NULL DEFAULT 'User',
    "accentByAgentJson" TEXT NOT NULL DEFAULT '{}',
    "horonEnabled" BOOLEAN NOT NULL DEFAULT true,
    "horonRemoteUrl" TEXT NOT NULL DEFAULT 'https://aisoulkeeper.com',
    "horonRemoteKeyCipher" TEXT,
    "horonRemoteKeyVersion" INTEGER,
    "horonBootPolicy" TEXT NOT NULL DEFAULT 'skip-persona-tagged',
    "jevBaseUrl" TEXT NOT NULL DEFAULT 'https://openrouter.ai/api/alpha',
    "jevApiKeyCipher" TEXT,
    "jevApiKeyVersion" INTEGER,
    "jevModel" TEXT NOT NULL DEFAULT 'perplexity/pplx-decider-v1.2',
    "mcpGatewayEnabled" BOOLEAN NOT NULL DEFAULT true,
    "mcpGatewayProfile" TEXT NOT NULL DEFAULT 'default',
    "pfLocalEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
