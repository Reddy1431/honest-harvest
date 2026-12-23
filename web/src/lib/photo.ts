// Makes a phone photo small enough to upload on a slow connection. This also removes the place where it was taken.
export async function shrink(file: File, largest = 1600): Promise<Blob> {
  if (file.type === 'application/pdf') return file
  const photo = await createImageBitmap(file).catch(() => { throw new Error('mime type not supported') })
  const canvas = document.createElement('canvas')
  for (const [part, quality] of [[1, 0.8], [0.75, 0.7], [0.55, 0.6]] as const) {
    const scale = Math.min(1, (largest * part) / Math.max(photo.width, photo.height))
    canvas.width = Math.round(photo.width * scale)
    canvas.height = Math.round(photo.height * scale)
    canvas.getContext('2d')?.drawImage(photo, 0, 0, canvas.width, canvas.height)
    const make = (type: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality))
    const webp = await make('image/webp')
    const small = webp?.type === 'image/webp' ? webp : await make('image/jpeg') // some iPhones cannot write WebP
    if (small && small.size < 900_000) return small
  }
  throw new Error('exceeded the maximum size')
}
