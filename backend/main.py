"""
VexaLens Forensic FastAPI Server
Exposes Error Level Analysis (ELA) endpoints powered by Pillow and NumPy.
"""

from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Body
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from typing import Optional, Literal
import base64
from backend.ela_engine import perform_ela, ChannelMode

app = FastAPI(
    title="VexaLens Forensic ELA API",
    version="2.0.0",
    description="Error Level Analysis (ELA) and Image Forensic Services powered by Pillow"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class ELARequest(BaseModel):
    image_base64: str = Field(..., description="Base64 encoded image string or data URL")
    quality: int = Field(95, ge=1, le=95, description="JPEG recompression quality (1-95; below 90 is discouraged)")
    multiplier: float = Field(1.0, ge=0.5, le=5.0, description="Heatmap amplification after automatic normalization")
    z_threshold: float = Field(6.0, ge=1.0, le=20.0, description="Robust block anomaly z-score threshold")
    channel: ChannelMode = Field("rgb", description="Color channel filtering (rgb, r, g, b, luminance)")
    invert: bool = Field(False, description="Whether to invert the heatmap colormap")
    luminance_only: bool = Field(False, description="Render difference in luminance/grayscale")
    file_name: Optional[str] = Field("image.jpg", description="Original file name")

@app.get("/api/ela/health")
def ela_health():
    return {
        "status": "operational",
        "service": "VexaLens ELA Forensic Engine",
        "engine": "Pillow / NumPy",
        "supported_formats": ["JPEG", "PNG", "WEBP", "TIFF", "BMP"]
    }

@app.post("/api/ela/analyze")
def analyze_ela_json(request: ELARequest):
    """Analyze an image sent as base64 string or data URL."""
    b64_str = request.image_base64
    if "," in b64_str:
        b64_str = b64_str.split(",", 1)[1]

    try:
        image_bytes = base64.b64decode(b64_str)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to decode base64 image: {str(e)}")

    try:
        result = perform_ela(
            image_bytes=image_bytes,
            quality=request.quality,
            multiplier=request.multiplier,
            channel=request.channel,
            invert=request.invert,
            luminance_only=request.luminance_only,
            file_name=request.file_name or "image.jpg",
            z_threshold=request.z_threshold,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"ELA processing error: {str(e)}")

@app.post("/api/ela/upload")
async def analyze_ela_upload(
    file: UploadFile = File(...),
    quality: int = Form(95, ge=1, le=95),
    multiplier: float = Form(1.0, ge=0.5, le=5.0),
    z_threshold: float = Form(6.0, ge=1.0, le=20.0),
    channel: str = Form("rgb"),
    invert: bool = Form(False),
    luminance_only: bool = Form(False)
):
    """Analyze an uploaded multipart/form-data image file."""
    try:
        image_bytes = await file.read()
        if not image_bytes:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")

        chan = channel.lower()
        if chan not in ("rgb", "r", "g", "b", "luminance"):
            chan = "rgb"

        result = perform_ela(
            image_bytes=image_bytes,
            quality=quality,
            multiplier=multiplier,
            channel=chan,  # type: ignore
            invert=invert,
            luminance_only=luminance_only,
            file_name=file.filename or "upload.jpg",
            z_threshold=z_threshold,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Internal ELA processing error: {str(e)}")

from typing import Optional, Literal, List
from backend.face_engine import (
    decode_image_bytes,
    detect_genuine_face,
    compare_two_faces,
    is_redundant_frame,
)
from backend.age_gender_engine import (
    ModelInferenceError,
    ModelUnavailableError,
    estimate_apparent_ages,
)
from backend.contrastive_deepfake_detector import (
    MAX_IMAGE_BYTES as CONTRASTIVE_DEEPFAKE_MAX_IMAGE_BYTES,
    ModelUnavailableError as ContrastiveDeepfakeModelUnavailableError,
    analyze_image as analyze_contrastive_deepfake,
)

class FaceDetectRequest(BaseModel):
    image_base64: str = Field(..., description="Base64 encoded image string or data URL")

class AgeEstimateRequest(BaseModel):
    image_base64: str = Field(..., description="Base64 encoded image string or data URL")

@app.post("/api/deepfake/contrastive")
async def analyze_contrastive_deepfake_image(file: UploadFile = File(...)):
    if file.content_type and not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Upload a supported image file.")
    image_bytes = await file.read(CONTRASTIVE_DEEPFAKE_MAX_IMAGE_BYTES + 1)
    if len(image_bytes) > CONTRASTIVE_DEEPFAKE_MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="The image exceeds the 25 MB local analysis limit.")
    try:
        return await run_in_threadpool(analyze_contrastive_deepfake, image_bytes)
    except ContrastiveDeepfakeModelUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

@app.post("/api/age-estimation/analyze")
def analyze_local_apparent_age(request: AgeEstimateRequest):
    try:
        image = decode_image_bytes(request.image_base64)
        if image.shape[0] * image.shape[1] > 30_000_000:
            raise HTTPException(status_code=413, detail="Image exceeds the 30-megapixel analysis limit.")
        return estimate_apparent_ages(image)
    except ModelUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ModelInferenceError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

class VideoFrameItem(BaseModel):
    timestamp: str
    frame_number: int
    image_base64: str

class FaceCompareRequest(BaseModel):
    reference_image_base64: str
    candidate_frames: List[VideoFrameItem]
    similarity_threshold: float = Field(0.68, ge=0.1, le=1.0)
    cadence_sec: float = Field(0.5, ge=0.1, le=10.0)

@app.post("/api/face-match/detect")
def detect_face_endpoint(req: FaceDetectRequest):
    """Detects human face, extracts 128D embedding, and checks for cartoon/animation."""
    try:
        img_bgr = decode_image_bytes(req.image_base64)
        face_info = detect_genuine_face(img_bgr)
        if not face_info:
            return {
                "detected": False,
                "error": "No human facial region could be located in this image."
            }
        return {
            "detected": True,
            "face": face_info
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Face detection error: {str(e)}")

@app.post("/api/face-match/compare")
def compare_photo_video_endpoint(req: FaceCompareRequest):
    """
    Performs forensic photo-to-video comparison:
    1. Detects reference face (rejects cartoons).
    2. Filters redundant video frames.
    3. Extracts 128D embeddings and calculates distinct facial and scene similarity.
    4. Evaluates against user threshold and cadence.
    """
    try:
        ref_bgr = decode_image_bytes(req.reference_image_base64)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid reference image: {str(e)}")

    ref_face = detect_genuine_face(ref_bgr)
    if not ref_face:
        return {
            "conclusion": "inconclusive",
            "best_facial_similarity": 0.0,
            "best_scene_similarity": 0.0,
            "candidate_matches": [],
            "frames_sampled": len(req.candidate_frames),
            "redundant_frames_skipped": 0,
            "explanation": "No valid human facial region was identified in the reference photograph.",
            "hindi_explanation": "संदर्भ फ़ोटो में कोई वैध मानव चेहरा नहीं मिला।",
            "ref_is_cartoon": False,
        }

    if ref_face.get("is_cartoon"):
        return {
            "conclusion": "cartoon_or_non_human",
            "best_facial_similarity": 0.0,
            "best_scene_similarity": 0.0,
            "candidate_matches": [],
            "frames_sampled": len(req.candidate_frames),
            "redundant_frames_skipped": 0,
            "explanation": "Reference image is an illustration or cartoon animation. Cartoon characters cannot be compared against real human video evidence.",
            "hindi_explanation": "संदर्भ छवि एक कार्टून या एनीमेशन है। कार्टून पात्रों को वास्तविक मानव वीडियो साक्ष्य से नहीं मिलाया जा सकता।",
            "ref_is_cartoon": True,
        }

    candidate_matches = []
    redundant_skipped = 0
    prev_frame_bgr = None

    threshold = req.similarity_threshold
    best_facial_score = 0.0
    best_scene_score = 0.0
    cartoon_detected_in_video = False

    for item in req.candidate_frames:
        try:
            cand_bgr = decode_image_bytes(item.image_base64)
        except Exception:
            continue

        # Redundant frame sampling check
        if prev_frame_bgr is not None and is_redundant_frame(prev_frame_bgr, cand_bgr):
            redundant_skipped += 1
            continue

        prev_frame_bgr = cand_bgr

        cand_face = detect_genuine_face(cand_bgr)
        if not cand_face:
            continue

        if cand_face.get("is_cartoon"):
            cartoon_detected_in_video = True
            facial_sim = 0.0
            scene_sim = 0.0
            conclusion_type = "cartoon_non_human"
        else:
            facial_sim, scene_sim, conclusion_type = compare_two_faces(
                ref_face, cand_face, ref_bgr, cand_bgr
            )

        if facial_sim > best_facial_score:
            best_facial_score = facial_sim
        if scene_sim > best_scene_score:
            best_scene_score = scene_sim

        # Candidate threshold check: filter candidate matches
        if facial_sim >= (threshold - 0.12):
            candidate_matches.append({
                "timestamp": item.timestamp,
                "frame_number": item.frame_number,
                "facial_similarity": facial_sim,
                "scene_similarity": scene_sim,
                "similarityScore": facial_sim,  # backwards compatibility with UI
                "candidateCropUrl": cand_face["crop_data_url"],
                "is_cartoon": cand_face.get("is_cartoon", False),
                "conclusion_type": conclusion_type,
            })

    # Sort candidates by facial similarity descending
    candidate_matches.sort(key=lambda c: c["facial_similarity"], reverse=True)

    # Determine forensic conclusion
    if cartoon_detected_in_video and best_facial_score == 0.0:
        conclusion = "cartoon_or_non_human"
        explanation = "Video footage contains cartoon/animated graphics. Never treat cartoon characters as verified human identity matches."
        hindi_explanation = "वीडियो में कार्टून/एनीमेशन दृश्य पाए गए। कार्टून पात्रों को मानव पहचान के रूप में कभी मान्य नहीं किया जाता।"
    elif len(candidate_matches) == 0 and best_facial_score == 0.0:
        conclusion = "no_match_above_threshold"
        explanation = f"No human faces matching reference exemplar were found across {len(req.candidate_frames)} sampled keyframes."
        hindi_explanation = f"विश्लेषण किए गए {len(req.candidate_frames)} फ़्रेमों में संदर्भ फ़ोटो से मेल खाने वाला कोई चेहरा नहीं मिला।"
    elif best_facial_score >= threshold:
        conclusion = "potential_visual_match"
        explanation = (
            f"Candidate facial structures visually matching reference photograph observed with facial similarity index of "
            f"{(best_facial_score * 100):.1f}% (Threshold: {(threshold * 100):.0f}%, Scene Similarity: {(best_scene_score * 100):.1f}%). "
            "Visual similarity is an investigative lead, not definitive legal proof of individual identity."
        )
        hindi_explanation = f"संदर्भ फ़ोटो से मिलती-जुलती चेहरे की संरचना {(best_facial_score * 100):.1f}% समानता के साथ वीडियो में देखी गई। यह केवल प्रारंभिक जाँच संकेत है।"
    else:
        conclusion = "no_match_above_threshold"
        explanation = (
            f"Sampled video frames yielded facial regions, but none exceeded the required forensic similarity threshold of "
            f"{(threshold * 100):.0f}% (highest candidate: {(best_facial_score * 100):.1f}%)."
        )
        hindi_explanation = f"वीडियो फ़्रेम में चेहरे मिले, परंतु कोई भी निर्धारित समानता सीमा ({(threshold * 100):.0f}%) से अधिक नहीं था।"

    return {
        "conclusion": conclusion,
        "best_facial_similarity": round(best_facial_score, 3),
        "best_scene_similarity": round(best_scene_score, 3),
        "bestSimilarityScore": round(best_facial_score, 3),  # UI compatibility
        "reference_crop_url": ref_face["crop_data_url"],
        "referenceFaceCropUrl": ref_face["crop_data_url"],  # UI compatibility
        "frames_sampled": len(req.candidate_frames),
        "framesSampled": len(req.candidate_frames),  # UI compatibility
        "redundant_frames_skipped": redundant_skipped,
        "candidateMatches": candidate_matches,
        "thresholdApplied": threshold,
        "explanation": explanation,
        "hindiExplanation": hindi_explanation,
        "consentNoticeAcknowledged": True,
        "biometricRetentionDisclaimer": (
            "Biometric feature vectors are generated in ephemeral memory for this analysis session only. "
            "No facial templates are stored or transmitted to external surveillance databases."
        ),
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="127.0.0.1", port=8000, reload=True)

