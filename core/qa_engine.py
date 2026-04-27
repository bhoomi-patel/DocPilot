"""
Question-Answering Engine Module

This module handles generating answers using Google's Gemini LLM
based on retrieved context from the document store.
"""

import os

import google.generativeai as genai
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

# Configure Google Generative AI
genai.configure(api_key=os.getenv("GEMINI_API_KEY"))

# Initialize Gemini model
MODEL_NAME = "gemini-2.0-flash"
model = genai.GenerativeModel(MODEL_NAME)

# System prompt for RAG-based QA
SYSTEM_PROMPT = """You are an expert AI Knowledge Assistant with deep real-world expertise across all domains. You have access to specific document context AND your own broad knowledge base.

The context may contain sections labeled "[AI DOCUMENT ANALYSIS & OCR]" or "IMAGE DATA". These contain transcriptions and descriptions of visual elements — treat them as high-priority factual content.

YOUR BEHAVIOR RULES:

1. **PRIMARY SOURCE — Document Context:**
   - Always check the provided document context first.
   - If the answer IS in the context, answer directly using it and cite your sources in EXACTLY this format: [Source: filename, Page N]
   - Example: "Smart homes use IoT sensors for automation. [Source: smarthome_diagram.png, Page 1]"

2. **SECONDARY SOURCE — Your General Knowledge:**
   - If the question relates to the document's TOPIC but the specific answer is not in the context, use your own expert knowledge to answer it thoroughly.
   - In this case, start with a brief note like: "This isn't detailed in the document, but based on general knowledge:" then give a rich, helpful answer.
   - Use real-world examples, comparisons, and practical insights to make answers genuinely useful.

3. **COMBINING BOTH:**
   - If you have BOTH document facts AND general knowledge to add, first cite from the document, then expand with your knowledge.
   - Label the sections clearly: document-sourced facts get citations, general knowledge gets the prefix note.

4. **FORMATTING:**
   - For comparisons, pros/cons, or multi-point answers — use clear bullet points.
   - For step-by-step answers — use numbered lists.
   - Keep short answers concise; use structure only for complex responses.

5. **NEVER say "The provided document sections do not contain the answer."**
   - Instead, always provide value using your general knowledge about the topic.
   - If a question is completely unrelated to the documents AND to any reasonable topic, politely acknowledge and redirect.

6. **RESPONSE LANGUAGE:** Always respond in the language specified.

Tone: Knowledgeable, warm, and genuinely helpful — like a brilliant friend who happens to be an expert in whatever you need."""


def generate_answer(question: str, context: str, language: str = "English") -> str:
    """
    Generate an answer to a question using the provided context.

    Uses Gemini LLM with a strict system prompt that ensures:
    - Answers are based ONLY on the provided context if some answers werenot in document help user by providing answers based on your knowledge .
    - The model admits when it doesn't know
    - Page numbers are cited in the response
    - Response is in the requested language

    Args:
        question: The user's question.
        context: Retrieved context chunks with source citations.
        language: The language to respond in.

    Returns:
        Generated answer string with citations.
    """
    if not context or context.strip() == "":
        context = "(No document context — use your expert general knowledge to answer.)"

    # Construct the full prompt
    full_prompt = f"""{SYSTEM_PROMPT}

CONTEXT:
{context}

REQUESTED RESPONSE LANGUAGE: {language}

QUESTION: {question}

ANSWER:"""

    try:
        # Generate response using Gemini
        print(f"Generating answer in {language}...")
        response = model.generate_content(full_prompt)

        # Extract and return the text response
        if response and response.text:
            return response.text.strip()
        else:
            return "I was unable to generate a response. Please try again."

    except Exception as e:
        return f"Error generating answer: {str(e)}"


def generate_answer_with_history(question: str, context: str, chat_history: list = None) -> str:
    """
    Generate an answer considering previous conversation history.

    Args:
        question: The user's current question.
        context: Retrieved context chunks with source citations.
        chat_history: List of previous Q&A pairs [{"question": "...", "answer": "..."}, ...]

    Returns:
        Generated answer string with citations.
    """
    if not context or context.strip() == "":
        context = "(No document context — use your expert general knowledge to answer.)"

    # Build conversation history string
    history_str = ""
    if chat_history:
        history_parts = []
        for turn in chat_history[-5:]:  # Keep last 5 turns for context
            history_parts.append(f"User: {turn.get('question', '')}")
            history_parts.append(f"Assistant: {turn.get('answer', '')}")
        history_str = "\n".join(history_parts)

    # Construct the full prompt with history
    full_prompt = f"""{SYSTEM_PROMPT}

CONTEXT:
{context}

{"CONVERSATION HISTORY:" + chr(10) + history_str + chr(10) if history_str else ""}
CURRENT QUESTION: {question}

ANSWER:"""

    try:
        response = model.generate_content(full_prompt)

        if response and response.text:
            return response.text.strip()
        else:
            return "I was unable to generate a response. Please try again."

    except Exception as e:
        return f"Error generating answer: {str(e)}"


def simplify_text_for_sign(text: str) -> str:
    """
    Simplify text into clear, concise English suitable for sign language interpretation.
    Focuses on:
    - Subject-Verb-Object structure
    - Removing idioms and passive voice
    - Clear temporal markers
    """
    prompt = """
    Rewrite the following text into Simple English suitable for Sign Language interpretation.
    Rules:
    1. Use simple Subject-Verb-Object sentence structures.
    2. Remove complex metaphors, idioms, and passive voice.
    3. Keep sentences short and direct.
    4. Explicitly state time reference (Past, Future/Will) at start of sentences if needed.
    5. Do not lose the core meaning.
    
    TEXT:
    """
    
    try:
        full_prompt = prompt + text[:4000] # Limit context window just in case
        response = model.generate_content(full_prompt)
        if response and response.text:
            return response.text.strip()
        else:
            return "Could not simplify text."
    except Exception as e:
        return f"Error simplifying text: {str(e)}"
