import fitz  # PyMuPDF
from typing import List, Dict
from io import BytesIO
import os
import re
import requests
from PIL import Image
from bs4 import BeautifulSoup
from docx import Document as DocxDoc
from pptx import Presentation
from core.vision import describe_image


def extract_pdf_pages(file_path: str, extract_images: bool = True) -> List[Dict]:
    """
    Extract text content AND image descriptions from each page of a PDF file.
    Uses PyMuPDF (fitz) for high-performance extraction and OCR fallback.
    """
    pages_data = []

    try:
        doc = fitz.open(file_path)

        for page in doc:
            page_number = page.number + 1
            print(f"Processing page {page_number}...")

            try:
                # 1. Standard text extraction
                standard_text = page.get_text("text") or ""
                image_list = page.get_images(full=True)
                
                # 2. Decision Logic: Should we OCR the full page?
                # We OCR if text is very short OR there are images on the page and text is sparse
                should_full_page_ocr = len(standard_text.strip()) < 300 or (len(image_list) > 0 and len(standard_text.strip()) < 1000)
                
                text = standard_text
                
                if should_full_page_ocr:
                    print(f"Page {page_number} triggers OCR fallback (Text len: {len(standard_text)}).")
                    pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
                    img = Image.open(BytesIO(pix.tobytes("png")))
                    
                    ocr_text = describe_image(img)
                    if ocr_text and not ocr_text.startswith("[Error"):
                        text = f"[EXTRACTED TEXT]\n{standard_text}\n\n[AI DOCUMENT ANALYSIS & OCR]\n{ocr_text}"
                        print(f"Successfully performed full-page analysis on page {page_number}")
                
                # 3. Individual Image Extraction
                image_text = ""
                if extract_images and not should_full_page_ocr:
                    if image_list:
                        for img_index, img_info in enumerate(image_list):
                            try:
                                xref = img_info[0]
                                base_image = doc.extract_image(xref)
                                image_bytes = base_image["image"]
                                image = Image.open(BytesIO(image_bytes))
                                
                                # Only describe images that are likely meaningful content
                                if image.width > 100 and image.height > 100:
                                    print(f"Analyzing embedded image {img_index+1} on page {page_number}...")
                                    description = describe_image(image)
                                    if description and not description.startswith("[Error"):
                                        image_text += f"\n\n--- IMAGE CONTENT (Page {page_number}, Item {img_index+1}) ---\n{description}\n"
                            except Exception as img_e:
                                print(f"Error processing image {img_index+1}: {img_e}")

                if image_text:
                    text += f"\n{image_text}"

                if text.strip():
                    pages_data.append({
                        "text": text.strip(),
                        "page_number": page_number
                    })

            except Exception as e:
                print(f"Error extracting content from page {page_number}: {e}")
                continue

        doc.close()
    except Exception as e:
        raise Exception(f"Error reading PDF file '{file_path}': {str(e)}")

    return pages_data


def extract_docx_pages(file_path: str) -> List[Dict]:
    """
    Extract text content from each paragraph of a DOCX file.
    Since Word documents don't have true physical pages, we group blocks of 
    roughly 500 words to simulate pages for consistent processing.
    """
    pages_data = []
    try:
        doc = DocxDoc(file_path)
        current_text = []
        current_word_count = 0
        virtual_page = 1
        
        for para in doc.paragraphs:
            if not para.text.strip():
                continue
            
            text = para.text.strip()
            current_text.append(text)
            current_word_count += len(text.split())
            
            # Use ~500 words as a "virtual page" limit
            if current_word_count >= 500:
                pages_data.append({
                    "text": "\n".join(current_text),
                    "page_number": virtual_page
                })
                current_text = []
                current_word_count = 0
                virtual_page += 1
        
        # Add remaining text
        if current_text:
            pages_data.append({
                "text": "\n".join(current_text),
                "page_number": virtual_page
            })
            
    except Exception as e:
        raise Exception(f"Error reading Word file '{file_path}': {str(e)}")
        
    return pages_data


def extract_pptx_slides(file_path: str) -> List[Dict]:
    """
    Extract text content from each slide of a PPTX file.
    Each slide is treated as a separate "page".
    """
    pages_data = []
    try:
        prs = Presentation(file_path)
        for i, slide in enumerate(prs.slides):
            slide_text = []
            for shape in slide.shapes:
                if hasattr(shape, "text"):
                    slide_text.append(shape.text)
            
            cleaned_text = "\n".join(slide_text).strip()
            if cleaned_text:
                pages_data.append({
                    "text": cleaned_text,
                    "page_number": i + 1
                })
    except Exception as e:
        raise Exception(f"Error reading PowerPoint file '{file_path}': {str(e)}")
        
    return pages_data


def extract_txt_pages(file_path: str) -> List[Dict]:
    """
    Extract text content from a plain text file.
    Splits content into ~500-word "virtual pages".
    """
    pages_data = []
    try:
        with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
            content = f.read()
            
        words = content.split()
        page_size = 500
        
        for i in range(0, len(words), page_size):
            virtual_page = (i // page_size) + 1
            text = " ".join(words[i : i + page_size])
            pages_data.append({
                "text": text,
                "page_number": virtual_page
            })
    except Exception as e:
        raise Exception(f"Error reading text file '{file_path}': {str(e)}")
        
    return pages_data


def extract_image_content(file_path: str) -> List[Dict]:
    """
    Extract AI description from an image file.
    The whole image is treated as a single "page".
    """
    try:
        from PIL import Image
        from core.vision import describe_image
        
        image = Image.open(file_path)
        print(f"Analyzing uploaded image: {file_path}...")
        description = describe_image(image)
        
        if not description or description.startswith("[Error"):
            description = "This is an image that the AI could not describe."
            
        return [{
            "text": f"IMAGE CONTENT: {description}",
            "page_number": 1
        }]
    except Exception as e:
        raise Exception(f"Error reading image file '{file_path}': {str(e)}")


def extract_url_content(url: str) -> List[Dict]:
    """
    Scrape text from a web URL and split it into virtual pages.
    """
    pages_data = []
    try:
        headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'}
        response = requests.get(url, headers=headers, timeout=10)
        response.encoding = response.apparent_encoding
        
        soup = BeautifulSoup(response.text, 'html.parser')
        
        # Remove script and style elements
        for script_or_style in soup(["script", "style", "nav", "footer", "header"]):
            script_or_style.decompose()

        # Get text
        text = soup.get_text(separator='\n')
        
        # Break into lines and remove leading/trailing whitespace
        lines = (line.strip() for line in text.splitlines())
        # Break multi-headlines into a line each
        chunks = (phrase.strip() for line in lines for phrase in line.split("  "))
        # Drop blank lines
        cleaned_text = "\n".join(chunk for chunk in chunks if chunk)
        
        words = cleaned_text.split()
        page_size = 500
        for i in range(0, len(words), page_size):
            virtual_page = (i // page_size) + 1
            combined_text = " ".join(words[i : i + page_size])
            pages_data.append({
                "text": combined_text,
                "page_number": virtual_page
            })
            
    except Exception as e:
        raise Exception(f"Error scraping URL '{url}': {str(e)}")
        
    return pages_data


def get_document_content(file_path: str, extract_images: bool = True) -> List[Dict]:
    """
    Generic dispatcher to extract pages from any supported document type.
    """
    ext = os.path.splitext(file_path)[1].lower()
    
    if ext == ".pdf":
        return extract_pdf_pages(file_path, extract_images)
    elif ext == ".docx":
        return extract_docx_pages(file_path)
    elif ext == ".pptx":
        return extract_pptx_slides(file_path)
    elif ext in [".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"]:
        return extract_image_content(file_path)
    elif ext in [".txt", ".md", ".py", ".js", ".html", ".css"]:
        return extract_txt_pages(file_path)
    else:
        # Fallback to text attempt
        try:
            return extract_txt_pages(file_path)
        except:
            raise Exception(f"Unsupported file format: {ext}")


def get_page_count(file_path: str) -> int:
    """
    Get the total number of pages (physical or virtual) in any supported document type.
    """
    try:
        # We use get_document_content to be accurate as "pages" for Word/Txt are virtual
        content = get_document_content(file_path, extract_images=False)
        return len(content)
    except Exception as e:
        print(f"Page count fallback: {e}")
        return 1
