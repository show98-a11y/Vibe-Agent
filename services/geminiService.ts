import { AspectRatio, ImageSize } from "../types";

// Prefer API_BASE (local .env) over OPENAI_BASE_URL to avoid contamination from host env vars
const cleanBase = (process.env.API_BASE || process.env.OPENAI_BASE_URL || "https://noapi.ggb.today/v1").trim();
const API_BASE = cleanBase.replace(/\s+/g, "").replace(/\/$/, "");
const API_KEY = process.env.OPENAI_API_KEY || process.env.API_KEY || process.env.GEMINI_API_KEY;

const ensureApiKey = async () => {
  if (!API_KEY || API_KEY === "undefined") {
    throw new Error("缺少 API Key，无法调用模型。");
  }
};

const openaiPost = async (path: string, body: unknown) => {
  await ensureApiKey();

  // Build safe URL and strip duplicate slashes/spaces
  const sanitizedPath = path.trim().replace(/\s+/g, "").replace(/^\//, "");
  const url = new URL(sanitizedPath, `${API_BASE}/`).toString();

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
      "api-key": API_KEY, // some gateways require this header name
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `请求失败: ${res.status}`);
  }
  return res.json();
};

const mapAspectRatioToSize = (ar: AspectRatio): string => {
  switch (ar) {
    case AspectRatio.SQUARE:
      return "1024x1024";
    case AspectRatio.PORTRAIT:
    case AspectRatio.MOBILE:
      return "1024x1792";
    case AspectRatio.WIDE:
    case AspectRatio.CINEMA:
    case AspectRatio.STANDARD:
    default:
      return "1792x1024";
  }
};

// Helper to slice a grid image into individual images
const sliceImageGrid = (base64Data: string, rows: number, cols: number): Promise<string[]> => {
  return new Promise((resolve, reject) => {
    if (rows === 1 && cols === 1) {
        resolve([base64Data]);
        return;
    }
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.onload = () => {
      const w = img.width;
      const h = img.height;
      const pieceWidth = Math.floor(w / cols);
      const pieceHeight = Math.floor(h / rows);
      
      const pieces: string[] = [];
      const canvas = document.createElement('canvas');
      canvas.width = pieceWidth;
      canvas.height = pieceHeight;
      const ctx = canvas.getContext('2d');
      
      if (!ctx) {
        reject(new Error("无法获取画布上下文"));
        return;
      }

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            ctx.clearRect(0, 0, pieceWidth, pieceHeight);
            // Source x, y, w, h -> Dest x, y, w, h
            ctx.drawImage(
                img, 
                c * pieceWidth, 
                r * pieceHeight, 
                pieceWidth, 
                pieceHeight, 
                0, 
                0, 
                pieceWidth, 
                pieceHeight
            );
            pieces.push(canvas.toDataURL('image/png'));
        }
      }
      resolve(pieces);
    };
    img.onerror = () => reject(new Error("无法加载图片进行切片"));
    img.src = base64Data;
  });
};

// Parse aspect ratio string to number
const getAspectRatioValue = (ar: string): number => {
  const [w, h] = ar.split(':').map(Number);
  return w / h;
};

// Helper to stitch multiple images into a grid with specific layout and aspect ratio
export const stitchImages = (
  files: File[], 
  layout: '2x2' | '3x3' = '2x2',
  targetAspectRatio: string = '16:9'
): Promise<string> => {
  return new Promise((resolve, reject) => {
    if (files.length === 0) {
      reject(new Error("No files provided"));
      return;
    }

    const rows = layout === '2x2' ? 2 : 3;
    const cols = layout === '2x2' ? 2 : 3;

    const images: HTMLImageElement[] = [];
    let loadedCount = 0;

    const checkDone = () => {
      loadedCount++;
      if (loadedCount === files.length) {
        drawGrid();
      }
    };

    files.forEach(file => {
      const img = new Image();
      img.onload = checkDone;
      img.onerror = checkDone; // Skip broken but continue
      img.src = URL.createObjectURL(file);
      images.push(img);
    });

    const drawGrid = () => {
      // Base width for high resolution
      const totalWidth = 2048; 
      // Calculate total height based on target aspect ratio
      const arValue = getAspectRatioValue(targetAspectRatio);
      const totalHeight = Math.round(totalWidth / arValue);

      const cellWidth = totalWidth / cols;
      const cellHeight = totalHeight / rows;

      const canvas = document.createElement('canvas');
      canvas.width = totalWidth;
      canvas.height = totalHeight;
      const ctx = canvas.getContext('2d');

      if (!ctx) {
        reject(new Error("Canvas context error"));
        return;
      }

      // Fill background
      ctx.fillStyle = "#0a0a0a";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      images.forEach((img, index) => {
        if (index >= rows * cols) return; // Limit to grid slots

        const r = Math.floor(index / cols);
        const c = index % cols;
        const x = c * cellWidth;
        const y = r * cellHeight;

        // Center Crop Logic (Object-fit: cover)
        const scale = Math.max(cellWidth / img.width, cellHeight / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        const ox = (cellWidth - w) / 2;
        const oy = (cellHeight - h) / 2;

        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, cellWidth, cellHeight);
        ctx.clip();
        ctx.drawImage(img, x + ox, y + oy, w, h);
        
        ctx.restore();
      });

      resolve(canvas.toDataURL('image/jpeg', 0.9));
    };
  });
};

const extractTextChoice = (response: any): string | undefined => {
  const msg = response?.choices?.[0]?.message;
  if (!msg) return undefined;

  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    const textPart = msg.content.find((c: any) => c.type === "text" || c.text);
    if (textPart) return textPart.text || textPart.content || textPart;
  }
  return undefined;
};

const findDataUrl = (text?: string): string | undefined => {
  if (!text) return undefined;
  const match = text.match(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/);
  return match ? match[0] : undefined;
};

const extractImageFromChat = (response: any): string | undefined => {
  const msg = response?.choices?.[0]?.message;
  if (!msg) return undefined;

  const content = msg.content;

  if (typeof content === "string") {
    return findDataUrl(content);
  }

  if (Array.isArray(content)) {
    for (const part of content) {
      if (part?.type === "image_url" && part.image_url?.url) {
        return part.image_url.url;
      }
      if (part?.type === "text" || part?.text) {
        const found = findDataUrl(part.text || part.content);
        if (found) return found;
      }
    }
  }

  // Some providers return base64 in `data` array even for chat
  const b64 = response?.data?.[0]?.b64_json;
  if (b64) return `data:image/png;base64,${b64}`;

  return undefined;
};

export interface ReferenceImageData {
  mimeType: string;
  data: string;
}

const isModelUnsupported = (err: any) => {
  const msg = err?.message || "";
  return (
    msg.includes("不支持的模型") ||
    msg.includes("model_not_found") ||
    msg.includes("unsupported") ||
    msg.includes("Model not found")
  );
};

export const generateMultiViewGrid = async (
  prompt: string,
  gridRows: number, // 1, 2 or 3
  gridCols: number, // 1, 2 or 3
  aspectRatio: AspectRatio,
  imageSize: ImageSize, 
  referenceImages: ReferenceImageData[] = [],
  contextImage?: string // Previous generation result for continuity
): Promise<{ fullImage: string, slices: string[] }> => {
  await ensureApiKey();
  
  const modelCandidates = [
    process.env.IMAGE_MODEL,
    "gemini-3-pro-image-preview",
    "gemini-3-pro-image-preview-4k",
    "gemini-3-pro-imagen",
    "gemini-3-pro"
  ].filter(Boolean) as string[];
  
  const errors: string[] = [];
  
  const isSingle = gridRows === 1 && gridCols === 1;
  const totalViews = gridRows * gridCols;
  const gridType = `${gridRows}x${gridCols}`;

  let finalPrompt = "";
  
  if (isSingle) {
      finalPrompt = `Create a high-fidelity CINEMATIC SINGLE FRAME shot based on the following:
      Subject Content: "${prompt}"
      
      Styling Instructions:
      - Cinematic lighting, shallow depth of field, high dynamic range.
      - Realistic textures, 8k resolution, photorealistic film look.
      - NO TEXT, NO UI, NO WATERMARKS.`;
  } else {
      finalPrompt = `MANDATORY LAYOUT: Create a SEAMLESS ${gridType} COLLAGE containing exactly ${totalViews} distinct panels.
        - The output image MUST be a single image divided into a ${gridRows} (rows) by ${gridCols} (columns) matrix.
        - Each panel shows the SAME subject/scene from a DIFFERENT angle or action moment.
        - LAYOUT: ZERO PADDING. NO THICK BORDERS. NO FRAMES. 
        - The grid should be tight and seamless.
        
        Subject Content: "${prompt}"
        
        Styling Instructions:
        - Cinematic lighting, high fidelity, 8k resolution, photorealistic.
        - No text, no UI elements.`;
  }

  // Continuity & references (best-effort via chat multimodal)
  const userParts: any[] = [];
  if (contextImage) {
    userParts.push({
      type: "image_url",
      image_url: { url: contextImage }
    });
    finalPrompt += `\n\nMaintain continuity with the previous shot (same characters, clothing, lighting, environment).`;
  }

  referenceImages.forEach(ref => {
    userParts.push({
      type: "image_url",
      image_url: { url: `data:${ref.mimeType};base64,${ref.data}` }
    });
  });

  userParts.push({ type: "text", text: finalPrompt });

  const targetSize = mapAspectRatioToSize(aspectRatio);

  const systemMsg = `You are an image generator for film storyboards.
- Return exactly ONE PNG image as a data URL (data:image/png;base64,...). Do NOT wrap in markdown.
- The image resolution should match approximately ${targetSize}.
- If multiple panels requested, compose them in one image according to the layout instructions.
- Do not include any additional text in the response.`;

  for (const model of modelCandidates) {
    try {
      const response = await openaiPost("/chat/completions", {
        model,
        messages: [
          { role: "system", content: systemMsg },
          { role: "user", content: userParts }
        ],
        temperature: 0.35,
        max_tokens: 4096
      });

      const dataUrl = extractImageFromChat(response);
      if (!dataUrl) throw new Error("未能生成图片");

      const panels = await sliceImageGrid(dataUrl, gridRows, gridCols);
      return { fullImage: dataUrl, slices: panels };

    } catch (error: any) {
      const msg = error?.message || String(error);
      errors.push(`${model}: ${msg}`);
      if (isModelUnsupported(error)) {
        continue; // try next model
      }
      // Non-model error: rethrow immediately
      throw error;
    }
  }

  throw new Error(`所有候选模型均不可用: ${errors.join(" | ")}`);
};

export const generateCameraMovement = async (
    prompt: string
): Promise<string> => {
    const model = "gemini-3-pro";

    const systemInstruction = `You are a specialized AI Video prompter assistant. 
    Analyze the scene description and provide a technical Camera Movement Prompt that can be used for video generation models (like Veo or Sora).
    Output ONLY the camera movement description. Max 15 words. English.`;

    try {
        const response = await openaiPost("/chat/completions", {
          model,
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: `Scene: ${prompt}` }
          ],
          temperature: 0.6,
          max_tokens: 120,
        });
        return extractTextChoice(response) || "Static shot, slow zoom.";
    } catch (error) {
        console.error("Camera gen error:", error);
        return "Cinematic movement.";
    }
};

export const analyzeAsset = async (
  fileBase64: string,
  mimeType: string,
  prompt: string
): Promise<string> => {
  const model = "gemini-3-pro";

  try {
    const response = await openaiPost("/chat/completions", {
      model,
      messages: [
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: `data:${mimeType};base64,${fileBase64}` } },
            { type: "text", text: prompt }
          ]
        }
      ],
      temperature: 0.4,
      max_tokens: 512,
    });

    return extractTextChoice(response) || "无法获取分析结果。";
  } catch (error) {
    console.error("Analysis error:", error);
    throw error;
  }
};

export const enhancePrompt = async (rawPrompt: string): Promise<string> => {
  const model = "gemini-3-pro";

  try {
    const response = await openaiPost("/chat/completions", {
      model,
      messages: [
        { role: "system", content: "You are a film director's assistant. Rewrite the following scene description into a detailed, cinematic image generation prompt. Focus on lighting, camera angle, texture, and mood. Keep it under 100 words." },
        { role: "user", content: rawPrompt }
      ],
      temperature: 0.7,
      max_tokens: 200,
    });
    return extractTextChoice(response) || rawPrompt;
  } catch (error) {
    console.error("Prompt enhancement error:", error);
    return rawPrompt;
  }
};

export const generateCinematicPrompt = async (
  baseIdea: string,
  referenceImages: ReferenceImageData[] = []
): Promise<string> => {
  const model = "gemini-3-pro";

  const systemInstruction = `You are a professional Director of Photography assistant.
  Your goal is to ENHANCE the user's existing idea with technical camera keywords, NOT to rewrite or replace their idea.
  
  Analyze the provided images (if any) and the user's text.
  Return a list of technical descriptors. Format: [Original User Idea] + ", " + [Technical Keywords]`;

  const contents: any[] = [];
  
  if (baseIdea.trim()) {
    contents.push({ type: "text", text: `User Idea: "${baseIdea}"` });
  }

  referenceImages.forEach(ref => {
    contents.push({
      type: "image_url",
      image_url: {
        url: `data:${ref.mimeType};base64,${ref.data}`
      }
    });
  });

  try {
    const response = await openaiPost("/chat/completions", {
      model,
      messages: [
        { role: "system", content: systemInstruction },
        { role: "user", content: contents }
      ],
      temperature: 0.7,
      max_tokens: 200,
    });
    return extractTextChoice(response) || baseIdea;
  } catch (error) {
    console.error("Auto-Director error:", error);
    return baseIdea;
  }
};

export const fileToBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => {
      const result = reader.result as string;
      const base64 = result.split(',')[1];
      resolve(base64);
    };
    reader.onerror = error => reject(error);
  });
};

export { ensureApiKey };
