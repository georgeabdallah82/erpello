// A phone photo is far larger than any screen here needs. It is made smaller in the browser before it is sent, which
// also drops where it was taken. If the browser can't read it, it goes as it is and the server decides.
const SIDE = 1600
export async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const picture = await createImageBitmap(file), scale = Math.min(1, SIDE / Math.max(picture.width, picture.height))
    if (scale === 1 && file.size < 300_000 && file.type !== 'image/jpeg') return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale)
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
    // PNG and WebP can be see-through, which JPEG would turn black.
    return await new Promise<Blob | null>(done => canvas.toBlob(done, file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp', 0.85)) ?? file
  } catch { return file }
}
