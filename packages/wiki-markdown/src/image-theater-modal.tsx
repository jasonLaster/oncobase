"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { DefaultWikiImage, type WikiImageComponent } from "./image-renderer.tsx";
import { getDownloadName, type TheaterImageState } from "./image-theater-state.ts";

export function ImageTheaterModal({
  image,
  ImageComponent = DefaultWikiImage,
  onImageChange,
  onClose,
}: {
  image: TheaterImageState;
  ImageComponent?: WikiImageComponent;
  onImageChange?: (image: TheaterImageState) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const activeThumbnailRef = useRef<HTMLButtonElement | null>(null);
  const downloadName = useMemo(() => getDownloadName(image.src), [image.src]);
  const slideImages = Array.isArray(image.images) ? image.images : null;
  const slideIndex = typeof image.index === "number" ? image.index : null;
  const canNavigate = Boolean(slideImages && slideImages.length > 1 && slideIndex !== null);
  const status =
    slideImages && slideIndex !== null && slideImages.length > 1
      ? `${slideIndex + 1} / ${slideImages.length}`
      : null;
  const goTo = useCallback((index: number) => {
    if (!slideImages || slideImages.length < 2) return;

    const nextIndex = ((index % slideImages.length) + slideImages.length) % slideImages.length;
    const nextImage = slideImages[nextIndex];
    if (!nextImage) return;

    onImageChange?.({
      ...nextImage,
      images: slideImages,
      index: nextIndex,
    });
  }, [onImageChange, slideImages]);
  const navigate = useCallback((delta: number) => {
    if (slideIndex === null) return;
    goTo(slideIndex + delta);
  }, [goTo, slideIndex]);
  const onModalKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") navigate(-1);
    if (event.key === "ArrowRight") navigate(1);
  });

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onModalKeyDown);
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog?.open) {
        dialog.close();
      }
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onModalKeyDown);
    };
  }, []);

  useEffect(() => {
    activeThumbnailRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [slideIndex]);

  const dismiss = () => {
    dialogRef.current?.close();
    onClose();
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-label={image.alt}
      aria-modal="true"
      className="wiki-image-theater"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <button
        aria-label="Dismiss image preview"
        className="wiki-image-theater__scrim"
        onClick={dismiss}
        type="button"
      />
      <div className="wiki-image-theater__frame">
        <div className="wiki-image-theater__toolbar">
          {canNavigate ? (
            <div className="wiki-image-theater__nav">
              <button
                aria-label="Previous slide"
                className="wiki-image-theater__button wiki-image-theater__button--icon"
                onClick={() => navigate(-1)}
                title="Previous slide"
                type="button"
              >
                <span aria-hidden="true">&lt;</span>
              </button>
              <span className="wiki-image-theater__status">{status}</span>
              <button
                aria-label="Next slide"
                className="wiki-image-theater__button wiki-image-theater__button--icon"
                onClick={() => navigate(1)}
                title="Next slide"
                type="button"
              >
                <span aria-hidden="true">&gt;</span>
              </button>
            </div>
          ) : (
            <span />
          )}
        </div>
        <div className="wiki-image-theater__body">
          {canNavigate && slideImages ? (
            <div aria-label="Thumbnails" className="wiki-image-theater__thumbnails" role="group">
              {slideImages.map((thumbnail, index) => {
                const active = index === slideIndex;
                return (
                  <button
                    aria-current={active ? "true" : undefined}
                    aria-label={`Show image ${index + 1} of ${slideImages.length}${thumbnail.alt ? `: ${thumbnail.alt}` : ""}`}
                    className="wiki-image-theater__thumbnail"
                    key={`${thumbnail.src}:${index}`}
                    onClick={() => goTo(index)}
                    ref={active ? activeThumbnailRef : undefined}
                    type="button"
                  >
                    <ImageComponent alt="" src={thumbnail.src} />
                    <span aria-hidden="true" className="wiki-image-theater__thumbnail-label">{index + 1}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <div className="wiki-image-theater__stage">
            <ImageComponent
              key={image.src}
              alt={image.alt}
              className="wiki-image-theater__image"
              loading="eager"
              onLoad={({ currentTarget }) => {
                const { naturalWidth, naturalHeight } = currentTarget;
                if (naturalWidth && naturalHeight) {
                  currentTarget.style.setProperty("--wiki-image-theater-aspect-ratio", String(naturalWidth / naturalHeight));
                }
              }}
              src={image.src}
            />
          </div>
        </div>
        <a
          aria-label="Download image"
          className="wiki-image-theater__button wiki-image-theater__button--icon wiki-image-theater__download"
          download={downloadName}
          href={image.src}
          title="Download image"
        >
          <svg aria-hidden="true" className="wiki-image-theater__icon" viewBox="0 0 24 24">
            <path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14" />
          </svg>
        </a>
      </div>
    </dialog>,
    document.body,
  );
}
