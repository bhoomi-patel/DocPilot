# 🚀 Start DocPilot Full-Stack Application
$env:TF_ENABLE_ONEDNN_OPTS = "0"
Write-Host "🚀 Initializing DocPilot AI Integrated Workspace..." -ForegroundColor Cyan

# 1. Environment Check (Critical for AI features)
if (-not (Test-Path .env)) {
    Write-Host "⚠️ Warning: .env file not found. Copy .env.template to .env and add your GEMINI_API_KEY." -ForegroundColor Yellow
} else {
    $apiKey = Get-Content .env | Select-String "GEMINI_API_KEY="
    if ($null -eq $apiKey -or $apiKey -match "your_actual_api_key_here") {
        Write-Host "⚠️ Warning: GEMINI_API_KEY is not set in .env. Document processing and Chat will not work." -ForegroundColor Yellow
    }
}

# 1. Install/Update Core Dependencies
Write-Host "📦 Ensuring dependencies are ready..." -ForegroundColor Green
pip install "fastapi[all]" uvicorn pydantic python-multipart google-generativeai chromadb sentence-transformers -q

# 2. Start the Unified Server
Write-Host "🌐 Starting Integrated Server (Port 8000)..." -ForegroundColor Green
Write-Host "   Local Access:     http://localhost:8000" -ForegroundColor Cyan
Write-Host "   Network Access:   Check your IP (e.g., http://192.168.x.x:8000)" -ForegroundColor Yellow
Write-Host "   API Logs:         Real-time logs will appear in this terminal." -ForegroundColor White

# Run backend/main.py which now serves the static frontend
python backend/main.py
