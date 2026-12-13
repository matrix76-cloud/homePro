/**
 * 이미지 압축 유틸리티
 * 기본: maxWidth 600px, quality 0.5 (JPEG)
 */

/* ─── 앨범 HEIC 사진 → JPEG (대표 제보 2026-12-14) ───
 * 삼성 등 안드로이드 '고효율 사진'은 앨범에 HEIC 로 저장된다. 안드로이드 웹뷰(크롬)는 HEIC 를
 * 그림으로 못 읽어 압축 단계에서 실패한다 — 카메라로 바로 찍은 사진(JPEG)과 PC 사진은 멀쩡해서
 * "카메라는 되고 저장된 사진은 안 된다"로 보인다. 파일 앞 바이트로 HEIC 를 알아보고, 그때만
 * 변환 라이브러리를 따로 받아(lazy) JPEG 로 바꾼다. 아니면 파일을 그대로 돌려준다. */
const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1", "heif"];

async function looksHeic(file) {
  const t = String(file?.type || "").toLowerCase();
  if (t === "image/heic" || t === "image/heif" || t === "image/heic-sequence" || t === "image/heif-sequence") return true;
  if (/\.(heic|heif)$/i.test(String(file?.name || ""))) return true;
  // 확장자 · 형식이 비어 오는 경우(웹뷰 content:// 등) — 'ftyp' 상자의 브랜드로 본다
  if (t && t !== "application/octet-stream" && t.startsWith("image/")) return false;
  try {
    const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
    const s = String.fromCharCode(...head);
    if (s.slice(4, 8) !== "ftyp") return false;
    return HEIC_BRANDS.some((b) => s.slice(8).includes(b));
  } catch {
    return false;
  }
}

export async function toDecodableImage(file) {
  if (!file || !(await looksHeic(file))) return file;
  const { heicTo } = await import("heic-to");
  const blob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.92 });
  const name = String(file.name || "photo").replace(/\.(heic|heif)$/i, "") + ".jpg";
  try { return new File([blob], name, { type: "image/jpeg" }); } catch { return blob; }
}

export const compressDetailImage = async (inputFile, maxWidth = 400, quality = 0.3) => {
  const file = await toDecodableImage(inputFile);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let w = img.width;
        let h = img.height;

        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }

        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);

        canvas.toBlob(
          (blob) => {
            if (!blob) return reject(new Error("이미지 압축 실패"));
            const ext = file.name.split(".").pop() || "jpg";
            const name = `compressed_${Date.now()}.${ext}`;
            const compressed = new File([blob], name, { type: blob.type });
            resolve(compressed);
          },
          "image/jpeg",
          quality
        );
      };
      img.onerror = () => reject(new Error("이미지 로드 실패"));
      img.src = e.target.result;
    };
    reader.onerror = () => reject(new Error("파일 읽기 실패"));
    reader.readAsDataURL(file);
  });
};

/**
 * 프로필 이미지 압축 (정사각 크롭, 작은 사이즈)
 * 기본: 300x300px, quality 0.45
 */
export const compressProfileImage = async (inputFile, maxSize = 400, quality = 0.3) => {
  const file = await toDecodableImage(inputFile);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = maxSize;
        canvas.height = maxSize;
        const ctx = canvas.getContext("2d");
        // 중앙 크롭
        const size = Math.min(img.width, img.height);
        const sx = (img.width - size) / 2;
        const sy = (img.height - size) / 2;
        ctx.drawImage(img, sx, sy, size, size, 0, 0, maxSize, maxSize);
        canvas.toBlob(
          (blob) => {
            if (!blob) return reject(new Error("이미지 압축 실패"));
            resolve(new File([blob], `profile_${Date.now()}.jpg`, { type: "image/jpeg" }));
          },
          "image/jpeg",
          quality
        );
      };
      img.onerror = () => reject(new Error("이미지 로드 실패"));
      img.src = e.target.result;
    };
    reader.onerror = () => reject(new Error("파일 읽기 실패"));
    reader.readAsDataURL(file);
  });
};
