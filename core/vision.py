"""
Vision Module for Image Processing

This module handles image description generation using Google's Gemini Vision models.
"""

import os
import google.generativeai as genai
from dotenv import load_dotenv
from PIL import Image

# Load environment variables
load_dotenv()

# Configure Google Generative AI
genai.configure(api_key=os.getenv("GEMINI_API_KEY"))

# Initialize Gemini Vision model
# Using gemini-2.0-flash as it is more robust and supports multimodal tasks
MODEL_NAME = "gemini-2.0-flash"
model = genai.GenerativeModel(MODEL_NAME)

def describe_image(image: Image.Image) -> str:
    """
    Generate a description for an image using Gemini Vision.

    Args:
        image: PIL Image object.

    Returns:
        A text description of the image content.
    """
    try:
        prompt = """
        You are an expert document analyzer and OCR engine.
        Analyze this image from a document and provide a comprehensive transcription.
        
        1. If there is TEXT: Transcribe it exactly, preserving the structure and hierarchy.
        2. If there are TABLES: Reconstruct them in a clear, markdown-like text format.
        3. If there are CHARTS/GRAPHS: Describe the data points, axes, and the main message.
        4. If there are FORMS: Extract the fields and the corresponding values.
        5. If there are IMAGES/DIAGRAMS: Describe them clearly in the context of the document.
        
        Provide a detailed, structured output that captures ALL information in the image for search and retrieval.
        """
        
        response = model.generate_content([prompt, image])
        
        if response and response.text:
            return response.text.strip()
        else:
            return "Image provided but no specific details could be extracted."
            
    except Exception as e:
        print(f"Error generating image description: {e}")
        return f"[Error describing image: {str(e)}]"
