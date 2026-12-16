// Pennywise – Azure-Infrastruktur (Ressourcengruppe-Scope)
// Bereitstellung:
//   az deployment group create -g <rg> -f infra/main.bicep -p infra/main.parameters.json
targetScope = 'resourceGroup'

@description('Azure-Region (Datenhaltung Schweiz)')
param location string = 'switzerlandnorth'

@description('Präfix für Ressourcennamen, z.B. pennywise-prod')
@minLength(3)
param namePrefix string

@description('Entra-Tenant-ID')
param tenantId string = subscription().tenantId

@description('Client-ID der App-Registrierung «Pennywise» (Bot + Web-API)')
param entraClientId string

@description('Optionale Entra-Gruppen-ID: nur deren Mitglieder dürfen die Web-Oberfläche nutzen')
param allowedGroupId string = ''

@allowed(['claude-foundry', 'azure-openai'])
param llmProvider string = 'claude-foundry'

@description('Name der Microsoft-Foundry-Ressource mit Claude-Deployment (bei llmProvider=claude-foundry)')
param foundryResourceName string = ''

@description('Claude-Deployment-Name in Foundry')
param claudeModel string = 'claude-opus-5-5'

@description('Azure-OpenAI-Account im Rahmen dieser Vorlage mitbereitstellen')
param deployAzureOpenAI bool = false

@description('Azure-OpenAI-Modell (nur wenn deployAzureOpenAI=true)')
param azureOpenAIModel string = 'gpt-4.1'
param azureOpenAIModelVersion string = '2025-04-14'

@description('Name der OAuth-Verbindung im Azure Bot (wird nach dem Deployment im Portal angelegt)')
param botOAuthConnectionName string = 'graph'

param appServiceSku string = 'P0v3'

var suffix = uniqueString(resourceGroup().id)
var appName = '${namePrefix}-${suffix}'
var useAoai = llmProvider == 'azure-openai' && deployAzureOpenAI

// ---------- Beobachtbarkeit ----------
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${namePrefix}-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 90
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: '${namePrefix}-ai'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logs.id
    DisableIpMasking: false
  }
}

// ---------- Identität (kein Client-Secret in Azure) ----------
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${namePrefix}-id'
  location: location
}

// ---------- Key Vault (für allfällige weitere Geheimnisse) ----------
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: take('${replace(namePrefix, '-', '')}kv${suffix}', 24)
  location: location
  properties: {
    tenantId: tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    enablePurgeProtection: true
    publicNetworkAccess: 'Enabled'
  }
}

var kvSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6'
resource vaultRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(vault.id, identity.id, kvSecretsUser)
  scope: vault
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', kvSecretsUser)
  }
}

// ---------- Azure OpenAI (optional) ----------
resource aoai 'Microsoft.CognitiveServices/accounts@2024-10-01' = if (useAoai) {
  name: '${namePrefix}-aoai-${suffix}'
  location: location
  kind: 'OpenAI'
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: '${namePrefix}-aoai-${suffix}'
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

resource aoaiDeployment 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = if (useAoai) {
  parent: aoai
  name: azureOpenAIModel
  sku: { name: 'DataZoneStandard', capacity: 50 }
  properties: {
    model: { format: 'OpenAI', name: azureOpenAIModel, version: azureOpenAIModelVersion }
  }
}

var cognitiveServicesOpenAIUser = '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
resource aoaiRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (useAoai) {
  name: guid(resourceGroup().id, identity.id, cognitiveServicesOpenAIUser)
  scope: aoai
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', cognitiveServicesOpenAIUser)
  }
}

// ---------- App Service ----------
resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: '${namePrefix}-plan'
  location: location
  kind: 'linux'
  sku: { name: appServiceSku }
  properties: { reserved: true }
}

resource web 'Microsoft.Web/sites@2023-12-01' = {
  name: appName
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    keyVaultReferenceIdentity: identity.id
    siteConfig: {
      linuxFxVersion: 'NODE|22-lts'
      appCommandLine: 'node dist/server/index.js'
      alwaysOn: true
      http20Enabled: true
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      healthCheckPath: '/health'
      appSettings: [
        { name: 'NODE_ENV', value: 'production' }
        { name: 'PORT', value: '8080' }
        { name: 'WEBSITES_PORT', value: '8080' }
        { name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsights.properties.ConnectionString }
        { name: 'ApplicationInsightsAgent_EXTENSION_VERSION', value: '~3' }
        { name: 'TENANT_ID', value: tenantId }
        { name: 'CLIENT_ID', value: entraClientId }
        { name: 'CLIENT_AUTH_MODE', value: 'managedIdentity' }
        { name: 'MANAGED_IDENTITY_CLIENT_ID', value: identity.properties.clientId }
        { name: 'API_AUDIENCE', value: 'api://${entraClientId}' }
        { name: 'ALLOWED_GROUP_ID', value: allowedGroupId }
        { name: 'BOT_OAUTH_CONNECTION_NAME', value: botOAuthConnectionName }
        { name: 'connections__serviceConnection__settings__clientId', value: entraClientId }
        { name: 'connections__serviceConnection__settings__tenantId', value: tenantId }
        { name: 'connections__serviceConnection__settings__authType', value: 'FederatedCredentials' }
        { name: 'connections__serviceConnection__settings__federatedClientId', value: identity.properties.clientId }
        { name: 'connectionsMap__0__serviceUrl', value: '*' }
        { name: 'connectionsMap__0__connection', value: 'serviceConnection' }
        { name: 'LLM_PROVIDER', value: llmProvider }
        { name: 'FOUNDRY_RESOURCE', value: foundryResourceName }
        { name: 'CLAUDE_MODEL', value: claudeModel }
        { name: 'AZURE_OPENAI_ENDPOINT', value: useAoai ? aoai!.properties.endpoint : '' }
        { name: 'AZURE_OPENAI_DEPLOYMENT', value: useAoai ? azureOpenAIModel : '' }
        { name: 'TIMEZONE', value: 'W. Europe Standard Time' }
        { name: 'IANA_TIMEZONE', value: 'Europe/Zurich' }
      ]
    }
  }
}

// Konsolen-Logs (inkl. Audit-Zeilen, ohne Inhalte) nach Log Analytics
resource webDiag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'to-log-analytics'
  scope: web
  properties: {
    workspaceId: logs.id
    logs: [
      { category: 'AppServiceConsoleLogs', enabled: true }
      { category: 'AppServiceHTTPLogs', enabled: true }
    ]
  }
}

// ---------- Azure Bot (Teams-Kanal) ----------
resource bot 'Microsoft.BotService/botServices@2022-09-15' = {
  name: '${namePrefix}-bot'
  location: 'global'
  kind: 'azurebot'
  sku: { name: 'S1' }
  properties: {
    displayName: 'Pennywise'
    endpoint: 'https://${web.properties.defaultHostName}/api/messages'
    msaAppId: entraClientId
    msaAppTenantId: tenantId
    msaAppType: 'SingleTenant'
    disableLocalAuth: true
    isStreamingSupported: false
  }
}

resource teamsChannel 'Microsoft.BotService/botServices/channels@2022-09-15' = {
  parent: bot
  name: 'MsTeamsChannel'
  location: 'global'
  properties: {
    channelName: 'MsTeamsChannel'
    properties: { isEnabled: true }
  }
}

output webAppName string = web.name
output webAppHost string = web.properties.defaultHostName
output managedIdentityClientId string = identity.properties.clientId
output managedIdentityPrincipalId string = identity.properties.principalId
output botName string = bot.name
output keyVaultName string = vault.name
