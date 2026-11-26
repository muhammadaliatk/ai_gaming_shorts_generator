"""Request payload schemas (validated with pydantic before any work starts)."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Motion = Literal["zoom_in", "zoom_out", "pan_left", "pan_right", "pan_up", "pan_down"]
RelPath = Field(min_length=1, max_length=512)


class Word(BaseModel):
    start: float
    end: float
    word: str
    probability: float | None = None


class Segment(BaseModel):
    start: float
    end: float
    text: str
    words: list[Word] = []


class TaskRequest(BaseModel):
    key: str = Field(min_length=1, max_length=200)
    payload: dict


class ProbeRequest(BaseModel):
    path: str = RelPath


class VoiceAnalyzePayload(BaseModel):
    audioPath: str = RelPath
    workDir: str = RelPath
    language: Literal["en"] = "en"


class PrepareImagesPayload(BaseModel):
    imagePaths: list[str] = Field(min_length=5, max_length=5)
    workDir: str = RelPath
    segments: list[Segment] = []
    voiceDuration: float = Field(ge=0, le=600)
    targetDuration: float = Field(default=60.0, gt=1, le=180)


class CinematicClipPayload(BaseModel):
    imagePath: str = RelPath
    outputPath: str = RelPath
    duration: float = Field(gt=0.2, le=60)
    motion: Motion = "zoom_in"
    seed: int = 0


class FitClipPayload(BaseModel):
    inputPath: str = RelPath
    outputPath: str = RelPath
    duration: float = Field(gt=0.2, le=60)


class SubtitlesPayload(BaseModel):
    segments: list[Segment]
    workDir: str = RelPath
    totalDuration: float = Field(gt=0, le=180)


class ComposeScene(BaseModel):
    clipPath: str = RelPath
    start: float = Field(ge=0)
    end: float = Field(gt=0)


class ComposePayload(BaseModel):
    scenes: list[ComposeScene] = Field(min_length=1, max_length=10)
    transitionDuration: float = Field(ge=0, le=2)
    voicePath: str = RelPath
    voiceDuration: float = Field(ge=0)
    backgroundMusic: bool = True
    category: str = "OTHER"
    subtitleOverlayList: str | None = None
    workDir: str = RelPath
    outputPath: str = RelPath
    duration: float = Field(gt=0, le=180)
    seed: str = "0"
