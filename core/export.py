"""
Export Module for Accessibility Formats

This module handles the conversion of document content into accessible formats:
1. BRF (Braille Ready Format) - Using ASCII Braille mapping
2. EPUB3 - Using EbookLib
"""
from uuid import uuid4


from ebooklib import epub

# ASCII Braille mapping (North American Braille Computer Code / Standard Format)
# Maps standard ASCII characters to the dot patterns used in BRF files
BRAILLE_MAP = {
    'a': 'a', 'b': 'b', 'c': 'c', 'd': 'd', 'e': 'e', 'f': 'f', 'g': 'g', 'h': 'h', 'i': 'i', 'j': 'j',
    'k': 'k', 'l': 'l', 'm': 'm', 'n': 'n', 'o': 'o', 'p': 'p', 'q': 'q', 'r': 'r', 's': 's', 't': 't',
    'u': 'u', 'v': 'v', 'w': 'w', 'x': 'x', 'y': 'y', 'z': 'z',
    'A': 'A', 'B': 'B', 'C': 'C', 'D': 'D', 'E': 'E', 'F': 'F', 'G': 'G', 'H': 'H', 'I': 'I', 'J': 'J',
    'K': 'K', 'L': 'L', 'M': 'M', 'N': 'N', 'O': 'O', 'P': 'P', 'Q': 'Q', 'R': 'R', 'S': 'S', 'T': 'T',
    'U': 'U', 'V': 'V', 'W': 'W', 'X': 'X', 'Y': 'Y', 'Z': 'Z',
    '0': '0', '1': '1', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9',
    ' ': ' ', '.': '4', ',': '1', ';': '2', ':': '3', '?': '8', '!': '6', '"': '0', "'": ',',
    '(': '<', ')': '>', '-': '-', '/': '/', '@': '@', '#': '#',
    '\n': '\r\n' # BRF uses CRLF
}

def text_to_braille_ascii(text: str) -> str:
    """
    Convert text to ASCII Braille (Grade 1 / Computer Braille).
    This is a direct 1-to-1 mapping suitable for basic BRF readers.
    """
    result = []
    for char in text:
        # Check map specific or simple literal if alphanumeric
        # In a real BRF, standard ascii letters map to dot patterns 
        # A=1, B=12, etc, which in .brf files are just stored as a, b, c...
        # The key difference is formatting and special chars.
        
        # We will preserve basics and ensure line width limits for BRF (usually 40 chars)
        if char in BRAILLE_MAP:
             result.append(BRAILLE_MAP[char])
        elif char.isalnum():
            # Fallback for other standard chars implies they map 1:1 in ASCII encoding of BRF
             result.append(char)
        else:
            # Replace unknown with space
            result.append(' ')
            
    return "".join(result)


def format_brf(text: str, title: str, width: int = 40) -> str:
    """
    Format text into BRF strict format (lines <= width chars).
    """
    # Header
    output = []
    
    # Simple word wrap
    words = text.split()
    current_line = ""
    
    # Title centered
    title_line = title[:width].center(width)
    output.append(title_line)
    output.append("") # Blank line
    
    for word in words:
        if len(current_line) + len(word) + 1 <= width:
            current_line += (" " + word) if current_line else word
        else:
            output.append(current_line)
            current_line = word
            
    if current_line:
        output.append(current_line)
        
    return "\r\n".join(output)


def create_brf_file(doc_title: str, content: str, output_path: str) -> str:
    """
    Create a .brf file from document content.
    """
    brf_content = format_brf(text_to_braille_ascii(content), doc_title)
    
    with open(output_path, 'w', encoding='ascii', errors='ignore') as f:
        f.write(brf_content)
        
    return output_path


def create_epub_file(doc_title: str, content: str, output_path: str) -> str:
    """
    Create an accessible .epub file from document content.
    """
    book = epub.EpubBook()

    # Metadata
    book.set_identifier(str(uuid4()))
    book.set_title(doc_title)
    book.set_language('en')
    book.add_author('DocPilot AI')

    # Create content chapter
    # Split content by double newlines to create paragraphs
    paragraphs = content.split('\n\n')
    html_content = f"<h1>{doc_title}</h1>"
    
    for p in paragraphs:
        if p.strip():
            html_content += f"<p>{p.strip()}</p>"

    c1 = epub.EpubHtml(title='Document Content', file_name='content.xhtml', lang='en')
    c1.content = html_content

    book.add_item(c1)

    # Add NCX and Nav
    book.add_item(epub.EpubNcx())
    book.add_item(epub.EpubNav())

    # Styling
    style = 'body { font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; line-height: 1.6; }'
    nav_css = epub.EpubItem(uid="style_nav", file_name="style/nav.css", media_type="text/css", content=style)
    book.add_item(nav_css)

    # Define Spine
    book.spine = ['nav', c1]

    # Write epub
    epub.write_epub(output_path, book, {})
    
    return output_path
