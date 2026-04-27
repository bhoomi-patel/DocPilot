"""
FastAPI Backend for RAG System

This module provides the REST API endpoints for document ingestion
and retrieval operations.
"""

import os
import sys
import shutil
import json
import re
from datetime import datetime
from pathlib import Path
from typing import List, Optional
from uuid import uuid4

from dotenv import load_dotenv

from fastapi import FastAPI, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
# from datetime import datetime as dt

# Load environment variables
load_dotenv()

# Add parent directory to path for imports
PROJ_ROOT = Path(__file__).parent.parent
sys.path.append(str(PROJ_ROOT))

from core.ingest import get_document_content, get_page_count, extract_url_content
from core.chunker import chunk_document
from core.storage import save_chunks_to_db
from core.retriever import get_context
from core.qa_engine import generate_answer
from models import Document

from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from fastapi import Request
import time

# Check for API Key
if not os.getenv("GEMINI_API_KEY"):
    print("WARNING: GEMINI_API_KEY not found in environment. Document analysis and Chat will fail.")

# Initialize FastAPI app
app = FastAPI(
    title="DocPilot - AI Document Assistant",
    description="Full-stack API for document ingestion, retrieval, and conversation.",
    version="1.1.0"
)

@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    icon_path = PROJ_ROOT / "frontend" / "favicon.ico"
    return FileResponse(icon_path) if icon_path.exists() else None

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Request Logging Middleware
@app.middleware("http")
async def log_requests(request: Request, call_next):
    start_time = time.time()
    response = await call_next(request)
    duration = time.time() - start_time
    
    # ANSI color codes for pretty terminal logs
    status_color = "\033[92m" if response.status_code < 400 else "\033[91m"
    reset_color = "\033[0m"
    method_color = "\033[94m" # Blue
    
    print(f"{method_color}{request.method}{reset_color} {request.url.path} - {status_color}{response.status_code}{reset_color} ({duration:.2f}s)")
    return response

# Project data directory (Unified at root)
DATA_DIR = PROJ_ROOT / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

# File paths
DOCUMENTS_FILE = DATA_DIR / "documents.json"
CHATS_FILE = DATA_DIR / "chats.json"
USERS_FILE = DATA_DIR / "users.json"


def load_json(file_path, default=[]):
    """Generic JSON loader."""
    if file_path.exists():
        with open(file_path, "r") as f:
            try:
                return json.load(f)
            except:
                return default
    return default


def save_json(file_path, data):
    """Generic JSON saver."""
    with open(file_path, "w") as f:
        json.dump(data, f, indent=2)


# Auth Models
class UserLogin(BaseModel):
    email: str
    password: str

class UserSignup(BaseModel):
    name: str
    email: str
    password: str
    role: Optional[str] = "User"

# Existing Models...
class UploadResponse(BaseModel):
    status: str
    doc_id: str
    filename: str
    uploaded_at: str
    tags: List[str]
    indexed_to_kb: bool
    page_count: int
    chunks_count: int

class HealthResponse(BaseModel):
    status: str
    message: str

class QueryRequest(BaseModel):
    question: str
    doc_id: Optional[str] = None
    language: Optional[str] = "English"

class QueryResponse(BaseModel):
    answer: str
    question: str
    sources_used: int

class ChatMessageRequest(BaseModel):
    role: str
    content: str
    timestamp: str
    doc_id: Optional[str] = None

class UrlIngestRequest(BaseModel):
    url: str
    user_email: str
    tags: Optional[str] = ""
    indexed_to_kb: Optional[bool] = True


# --- AUTH ENDPOINTS ---
@app.post("/auth/signup", tags=["Authentication"])
async def signup(user: UserSignup):
    users = load_json(USERS_FILE, [])
    if any(u["email"] == user.email for u in users):
        raise HTTPException(status_code=400, detail="Email already registered")
    
    new_user = user.model_dump()
    users.append(new_user)
    save_json(USERS_FILE, users)
    
    print(f"New user registered: {user.email}")
    return {"status": "success", "user": {"name": user.name, "email": user.email, "role": user.role}}

@app.post("/auth/signin", tags=["Authentication"])
async def signin(user: UserLogin):
    users = load_json(USERS_FILE, [])
    found_user = next((u for u in users if u["email"] == user.email and u["password"] == user.password), None)
    
    if not found_user:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    
    print(f"User signed in: {user.email}")
    return {"status": "success", "user": {"name": found_user["name"], "email": found_user["email"], "role": found_user.get("role", "User")}}

# --- DOCUMENTS ENDPOINTS ---
@app.get("/health", response_model=HealthResponse, tags=["Server Check"])
async def health_check():
    return HealthResponse(status="ok", message="DocPilot AI API is running")

@app.get("/documents", tags=["Documents"])
async def get_documents(email: Optional[str] = None):
    all_docs = load_json(DOCUMENTS_FILE, [])
    
    # Filter by user if email provided
    if email:
        docs = [d for d in all_docs if d.get("user_email") == email]
    else:
        docs = all_docs

    # Calculate global stats for the filtered set
    total_chunks = sum(doc.get("chunks_count", 0) for doc in docs)
    return {
        "documents": docs,
        "stats": {
            "totalDocs": len(docs),
            "totalChunks": total_chunks
        }
    }

@app.post("/upload", response_model=UploadResponse, tags=["Ingestion"])
async def upload_document(
    file: UploadFile = File(...),
    user_email: str = Form(...),
    tags: str = Form(default=""),
    indexed_to_kb: bool = Form(default=True),
    extract_images: bool = Form(default=True)
):
    allowed_extensions = {".pdf", ".docx", ".pptx", ".txt", ".md", ".py", ".js", ".html", ".css", ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"}
    file_ext = Path(file.filename).suffix.lower()
    if file_ext not in allowed_extensions:
        raise HTTPException(status_code=400, detail=f"Unsupported format: {file_ext}")

    try:
        doc_id = uuid4()
        uploaded_at = datetime.now()
        filename = file.filename
        tag_list = [tag.strip() for tag in tags.split(",") if tag.strip()] if tags else []

        file_path = DATA_DIR / filename
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
        
        pages_data = get_document_content(str(file_path), extract_images=extract_images)
        page_count = len(pages_data) if pages_data else 1
        chunks_count = 0

        if indexed_to_kb:
            chunks = chunk_document(pages_data, doc_id)
            doc_metadata = {"doc_id": str(doc_id), "filename": filename, "tags": tag_list, "page_count": page_count}
            chunks_count = save_chunks_to_db(chunks, doc_metadata)

        doc_data = {
            "doc_id": str(doc_id),
            "user_email": user_email,
            "filename": filename,
            "uploaded_at": uploaded_at.isoformat(),
            "tags": tag_list,
            "indexed_to_kb": indexed_to_kb,
            "page_count": page_count,
            "chunks_count": chunks_count
        }

        documents = load_json(DOCUMENTS_FILE, [])
        documents.append(doc_data)
        save_json(DOCUMENTS_FILE, documents)

        return UploadResponse(
            status="success", doc_id=str(doc_id), filename=filename,
            uploaded_at=uploaded_at.isoformat(), tags=tag_list,
            indexed_to_kb=indexed_to_kb, page_count=page_count, chunks_count=chunks_count
        )
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        await file.close()

@app.post("/query", response_model=QueryResponse, tags=["Query"])
async def query_documents(request: QueryRequest):
    try:
        context = get_context(query=request.question, doc_id=request.doc_id, n_results=10)
        no_context = not context or context.strip() == ""
        sources_count = context.count("---") + 1 if context and not no_context else 0

        answer = generate_answer(
            question=request.question,
            context=context if not no_context else "(No document context available)",
            language=request.language
        )
        return QueryResponse(answer=answer, question=request.question, sources_used=sources_count)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/ingest-url", response_model=UploadResponse, tags=["Ingestion"])
async def ingest_url(request: UrlIngestRequest):
    try:
        doc_id = uuid4()
        clean_name = re.sub(r'[^a-zA-Z0-9]', '_', request.url.split('//')[-1])[:50]
        filename = f"web_{clean_name}.txt"
        tag_list = [tag.strip() for tag in request.tags.split(",") if tag.strip()] if request.tags else ["web"]

        pages_data = extract_url_content(request.url)
        if not pages_data:
            raise HTTPException(status_code=400, detail="No content from URL")

        file_path = DATA_DIR / filename
        content_buffer = "\n".join([p["text"] for p in pages_data])
        with open(file_path, "w", encoding="utf-8") as f:
            f.write(f"SOURCE: {request.url}\n\n" + content_buffer)

        chunks_count = 0
        if request.indexed_to_kb:
            chunks = chunk_document(pages_data, doc_id)
            doc_metadata = {"doc_id": str(doc_id), "filename": filename, "url": request.url, "tags": tag_list, "page_count": len(pages_data)}
            chunks_count = save_chunks_to_db(chunks, doc_metadata)

        doc_data = {
            "doc_id": str(doc_id), 
            "user_email": request.user_email,
            "filename": filename, 
            "url": request.url,
            "uploaded_at": datetime.now().isoformat(), "tags": tag_list,
            "indexed_to_kb": request.indexed_to_kb, "page_count": len(pages_data), "chunks_count": chunks_count
        }

        documents = load_json(DOCUMENTS_FILE, [])
        documents.append(doc_data)
        save_json(DOCUMENTS_FILE, documents)

        return UploadResponse(
            status="success", doc_id=str(doc_id), filename=filename,
            uploaded_at=doc_data["uploaded_at"], tags=tag_list,
            indexed_to_kb=request.indexed_to_kb, page_count=len(pages_data), chunks_count=chunks_count
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/documents/{doc_id}/view", tags=["Documents"])
async def view_document(doc_id: str):
    documents = load_json(DOCUMENTS_FILE, [])
    doc_meta = next((d for d in documents if d["doc_id"] == doc_id), None)
    if not doc_meta: raise HTTPException(status_code=404, detail="Not found")
    file_path = DATA_DIR / doc_meta["filename"]
    if not file_path.exists(): raise HTTPException(status_code=404, detail="File not found")
    import mimetypes
    ct, _ = mimetypes.guess_type(str(file_path))
    return FileResponse(path=str(file_path), media_type=ct or "application/octet-stream")

@app.get("/documents/{doc_id}/content", tags=["Documents"])
async def get_document_raw_content(doc_id: str):
    documents = load_json(DOCUMENTS_FILE, [])
    doc_meta = next((d for d in documents if d["doc_id"] == doc_id), None)
    if not doc_meta: raise HTTPException(status_code=404)
    file_path = DATA_DIR / doc_meta["filename"]
    try:
        pages_data = get_document_content(str(file_path), extract_images=False)
        return {"text": "\n\n".join([p["text"] for p in pages_data]), "filename": doc_meta["filename"]}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/chats", tags=["Chat"])
async def get_chat_history(email: Optional[str] = None):
    all_chats = load_json(CHATS_FILE, [])
    if email:
        return [c for c in all_chats if c.get("user_email") == email]
    return all_chats

class SaveChatRequest(ChatMessageRequest):
    user_email: str

@app.post("/chats", tags=["Chat"])
async def save_chat_message(request: SaveChatRequest):
    chats = load_json(CHATS_FILE, [])
    chats.append(request.dict())
    if len(chats) > 100: chats = chats[-100:] # Increased history for multi-user
    save_json(CHATS_FILE, chats)
    return {"status": "success"}

@app.delete("/documents/{doc_id}", tags=["Documents"])
async def delete_document(doc_id: str):
    from core.storage import delete_document_chunks
    documents = load_json(DOCUMENTS_FILE, [])
    doc = next((d for d in documents if d["doc_id"] == doc_id), None)
    if not doc: raise HTTPException(status_code=404)
    delete_document_chunks(doc_id)
    documents.remove(doc)
    save_json(DOCUMENTS_FILE, documents)
    file_path = DATA_DIR / doc["filename"]
    if file_path.exists(): os.remove(file_path)
    return {"message": "Deleted"}

# --- ACCESSIBILITY ---
class SimpleTextRequest(BaseModel):
    text: str
@app.post("/simplify", tags=["Accessibility"])
async def simplify_text(request: SimpleTextRequest):
    from core.qa_engine import simplify_text_for_sign
    return {"simplified_text": simplify_text_for_sign(request.text)}

class ExplainRequest(BaseModel):
    text: str
@app.post("/explain", tags=["Accessibility"])
async def explain_text(request: ExplainRequest):
    """Refined endpoint for short, accessibility-focused word definitions."""
    from core.qa_engine import model
    prompt = (
        f"Explain the word or phrase '{request.text}' clearly and concisely. "
        "Provide one descriptive but brief sentence for the definition and one high-quality example sentence. "
        "Format exactly as: 'Definition: [sentence] Example: [sentence]'. "
        "Keep it clear and under 40 words total."
    )
    try:
        response = model.generate_content(prompt)
        text = response.text.strip() if response and response.text else "Definition not available."
        # Ensure fallback for common parsing errors
        if "Definition:" not in text:
            text = f"Definition: {text}"
        return {"explanation": text}
    except Exception as e:
        print(f"Explain error: {e}")
        return {"explanation": "Service currently unavailable."}

class TTSRequest(BaseModel):
    text: str
    rate: Optional[float] = 1.0

@app.post("/tts", tags=["Accessibility"])
async def generate_tts(request: TTSRequest):
    import pyttsx3
    import tempfile
    try:
        engine = pyttsx3.init()
        # Ensure rate is set based on multiplier (default is around 200)
        default_rate = engine.getProperty('rate')
        engine.setProperty('rate', int(default_rate * request.rate))
        
        # We need a temp file that is fully written before we send it
        with tempfile.NamedTemporaryFile(delete=False, suffix=".wav") as temp_file:
            temp_path = temp_file.name
        
        engine.save_to_file(request.text, temp_path)
        engine.runAndWait()
        
        return FileResponse(
            path=temp_path, 
            media_type="audio/wav", 
            headers={"Access-Control-Expose-Headers": "Content-Disposition"}
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# --- STATIC FRONTEND SERVING ---
# Mount the frontend directory at the root to allow relative paths in index.html
app.mount("/", StaticFiles(directory=PROJ_ROOT / "frontend", html=True), name="static")

if __name__ == "__main__":
    import uvicorn
    # Use 0.0.0.0 for cross-device access
    uvicorn.run(app, host="0.0.0.0", port=8000)

