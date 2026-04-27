# DocPilot - AI-Based Document Assistant

An intelligent, accessibility-first AI document companion that transforms how you interact with your information.


[Explore Features](#main-features) • [Tech Stack](#tech-stack) • [Methodology](#methodology-used) • [Structure](#project-structure)


## Project Overview
**DocPilot** is a production-grade AI Document Assistant built on the **RAG (Retrieval-Augmented Generation)** architecture. Unlike traditional document viewers, DocPilot doesn't just display text—it understands it. By combining state-of-the-art Large Language Models (LLMs) with advanced vector search and a commitment to accessibility, DocPilot provides a seamless conversational interface for your entire document library.

---

## Main Features

### 📂 Intelligent Ingestion
*   **Multi-Format Support**: Chat with PDFs, Word docs, PowerPoints, and source code.
*   **Web-to-Chat**: Paste a URL and instantly analyze web content.
*   **Vision AI**: Upload images or charts and the AI will describe and index them.

### Semantic Search & RAG
- **Context-Aware Retrieval**: Uses vector embeddings to find the exact piece of information you need, even if you don't use the exact words from the text.
- **Library-Wide Intelligence**: Query across your entire collection of documents simultaneously.
- **Citations & Sources**: Every answer includes clickable references to the source file and page number, ensuring 0% hallucination.

###  Magic Mode: Voice-First Interaction
- **Hands-Free Navigation**: Wake word *"DocPilot"* triggers voice commands.
- **Audio Feedback**: High-quality Text-to-Speech (TTS) for all AI responses with adjustable rates.

### Accessibility Suite
- **Clarity Mode**: Simplifies complex legal or technical jargon into "Simple English".
- **Vision-to-Text**: Automatically generates detailed ALT-text and descriptions for charts, diagrams, and images.
- **High Contrast & Zoom**: Dynamic UI scaling and theme support for inclusive user experience.

---

## Methodology Used
DocPilot follows a rigorous data processing pipeline:
1.  **Ingestion & Parsing**: Documents are parsed using high-fidelity libraries. Images trigger an **AI Vision Analysis** pass.
2.  **Semantic Chunking**: Content is segmented to preserve context during retrieval.
3.  **Vectorization**: Using **Google Gemini Embeddings**, text chunks are stored in **ChromaDB**.
4.  **Retrieval Engine**: Performs similarity searches to find the most relevant context.
5.  **Grounded Generation**: Output is generated using **Gemini 2.0 Flash**, ensuring speed and reasoning.

---

##  Tech Stack

| Technology | Role in System |
| :--- | :--- |
| **FastAPI** | High-performance Asynchronous Backend Engine |
| **Google Gemini 2.0** | Multimodal Brain for Reasoning & Vision |
| **ChromaDB** | Lightweight Vector Database for local embedding storage |
| **PyMuPDF / docx** | High-fidelity Document Parsing |
| **Vanilla JS / CSS3** | Glassmorphism Frontend with zero framework overhead |
| **Web Speech API** | Browser-native voice recognition and synthesis |

---

## Project Structure

```text
Document_assistance/
├── backend/            # FastAPI Backend API & Controllers
├── frontend/           # Glassmorphism Frontend (HTML/CSS/JS)
├── core/               # RAG Logic (Ingest, Chunk, Retrieve, QA)
├── data/               # Local Database & Document Storage (Git Ignored)
├── tests/              # Comprehensive Unit & Integration Tests
├── .env                # Environment Configuration
├── requirements.txt    # Python Dependencies
└── start_docpilot.ps1   # Unified PowerShell Entry Point
```

---

## Quick Start

1.  **Clone & Install**:
    ```bash
    git clone https://github.com/your-username/docpilot.git
    cd docpilot
    pip install -r requirements.txt
    ```
2.  **Configure Environment**:
    Create a `.env` file in the root:
    ```env
    GEMINI_API_KEY=your_key_here
    ```
3.  **Launch**:
    ```powershell
    .\start_docpilot.ps1
    ```
4.  **Access**: Open `http://localhost:8000` in your browser.

---

## Contributing
Contributions are welcome! Please feel free to submit a Pull Request.

---
<div align="center">
Built for a more accessible and intelligent web.
</div>