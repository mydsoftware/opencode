[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })]
    [string]$ServerPath,
    [Parameter(Mandatory = $true)]
    [ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })]
    [string]$ModelPath,
    [ValidateRange(512, 131072)]
    [int]$ContextSize = 4096,
    [ValidateRange(0, 999)]
    [int]$GpuLayers = 0,
    [ValidateRange(15, 900)]
    [int]$StartupTimeoutSec = 180,
    [ValidateRange(5, 300)]
    [int]$RequestTimeoutSec = 90
)
$ErrorActionPreference = "Stop"
$server = (Resolve-Path -LiteralPath $ServerPath).Path
$model = (Resolve-Path -LiteralPath $ModelPath).Path
if ([IO.Path]::GetExtension($model) -ne ".gguf") { throw "ModelPath must point to a .gguf file." }
if ((Get-Item -LiteralPath $model).Length -lt 1MB) { throw "The GGUF file is unexpectedly small. Check that the download is complete." }

$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
$port = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
$listener.Stop()
$apiKey = [Guid]::NewGuid().ToString("N")
$runId = [Guid]::NewGuid().ToString("N")
$logRoot = Join-Path ([IO.Path]::GetTempPath()) "myd-llama-smoke"
New-Item -ItemType Directory -Path $logRoot -Force | Out-Null
$stdout = Join-Path $logRoot "$runId.stdout.log"
$stderr = Join-Path $logRoot "$runId.stderr.log"

# Bind only to loopback and use a one-run API key.
$quotedModel = [char]34 + $model + [char]34
$arguments = @("-m", $quotedModel, "-c", "$ContextSize", "--host", "127.0.0.1", "--port", "$port", "--n-gpu-layers", "$GpuLayers", "--api-key", $apiKey, "--no-ui") -join " "
$process = $null
$baseUrl = "http://127.0.0.1:$port"
try {
    Write-Host "[1/4] Starting llama.cpp server..." -ForegroundColor Cyan
    $process = Start-Process -FilePath $server -ArgumentList $arguments -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    Write-Host "Process ID: $($process.Id)"
    Write-Host "Endpoint: $baseUrl"
    Write-Host "GPU layers: $GpuLayers (0 = CPU-only)"
    Write-Host "[2/4] Waiting for model load..."
    $deadline = (Get-Date).AddSeconds($StartupTimeoutSec)
    $ready = $false
    while ((Get-Date) -lt $deadline) {
        $process.Refresh()
        if ($process.HasExited) {
            $details = if (Test-Path $stderr) { (Get-Content $stderr -Tail 40 -ErrorAction SilentlyContinue) -join [Environment]::NewLine } else { "" }
            throw "llama-server exited with code $($process.ExitCode). $details"
        }
        try {
            $health = Invoke-RestMethod -Method Get -Uri "$baseUrl/health" -TimeoutSec 3
            if ($health.status -eq "ok") { $ready = $true; break }
        }
        catch {
            # HTTP 503 is expected while llama.cpp is loading the model.
        }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) {
        $details = if (Test-Path $stderr) { (Get-Content $stderr -Tail 40 -ErrorAction SilentlyContinue) -join [Environment]::NewLine } else { "" }
        throw "Timed out waiting for /health. $details"
    }
    $headers = @{ Authorization = "Bearer $apiKey" }
    $models = Invoke-RestMethod -Method Get -Uri "$baseUrl/v1/models" -Headers $headers -TimeoutSec 15
    $modelId = @($models.data)[0].id
    if ([string]::IsNullOrWhiteSpace($modelId)) { throw "The server is healthy but /v1/models returned no model ID." }
    Write-Host "[3/4] Model loaded: $modelId" -ForegroundColor Green
    $body = @{
        model = $modelId
        messages = @(
            @{ role = "system"; content = "You are a concise assistant. Answer in the same language as the user." },
            @{ role = "user"; content = "Reply briefly in Persian and confirm that the local model is running." }
        )
        temperature = 0.1
        max_tokens = 64
        stream = $false
    } | ConvertTo-Json -Depth 8
    Write-Host "[4/4] Sending one local chat-completion request..."
    $response = Invoke-RestMethod -Method Post -Uri "$baseUrl/v1/chat/completions" -Headers $headers -ContentType "application/json" -Body $body -TimeoutSec $RequestTimeoutSec
    $answer = [string]$response.choices[0].message.content
    if ([string]::IsNullOrWhiteSpace($answer)) { throw "The chat endpoint returned an empty assistant message." }
    Write-Host ""
    Write-Host "PASS: local GGUF inference completed." -ForegroundColor Green
    Write-Host "Model: $modelId"
    Write-Host "Answer: $answer"
    if ($response.usage) {
        Write-Host "Prompt tokens: $($response.usage.prompt_tokens)"
        Write-Host "Completion tokens: $($response.usage.completion_tokens)"
    }
    Write-Host "Logs: $logRoot"
}
finally {
    if ($process -and -not $process.HasExited) {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
        $process.WaitForExit(5000) | Out-Null
    }
}
