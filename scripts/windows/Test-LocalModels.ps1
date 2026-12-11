[CmdletBinding()]
param(
    [string[]]$BaseUrls = @(
        "http://127.0.0.1:1234/v1",
        "http://127.0.0.1:11434/v1"
    ),
    [int]$TimeoutSec = 5
)

$ErrorActionPreference = "Stop"
$foundAny = $false

foreach ($baseUrl in $BaseUrls) {
    $normalized = $baseUrl.TrimEnd("/")
    $modelsUrl = "$normalized/models"

    Write-Host ""
    Write-Host "Checking $modelsUrl" -ForegroundColor Cyan

    try {
        $response = Invoke-RestMethod -Method Get -Uri $modelsUrl -TimeoutSec $TimeoutSec
        $models = @($response.data)

        if ($models.Count -eq 0) {
            Write-Warning "Endpoint responded, but no models were returned."
            continue
        }

        $foundAny = $true
        Write-Host "Connected. Model IDs:" -ForegroundColor Green

        foreach ($model in $models) {
            if ($model.id) {
                Write-Host "  $($model.id)"
            }
        }
    }
    catch {
        Write-Warning "Unavailable: $($_.Exception.Message)"
    }
}

Write-Host ""
if ($foundAny) {
    Write-Host "Local model endpoint check completed." -ForegroundColor Green
    exit 0
}

Write-Error "No local OpenAI-compatible model endpoint was reachable."
exit 1
