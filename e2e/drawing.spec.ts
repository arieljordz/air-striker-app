import { expect, openGame, test } from './game';

test.use({ drawing: true, viewport: { width: 480, height: 300 } });

test('the 3D scene is really drawn', async ({ page }) => {
  await openGame(page);
  const colours = await page.evaluate(() => {
    const { airStriker } = window;
    const gl = airStriker.renderer.getContext();
    // The picture can only be read right after it is drawn
    airStriker.draw(0, 0, 0);
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return new Set(new Uint32Array(pixels.buffer)).size;
  });
  // An empty or failed scene has one colour, or a few
  expect(colours).toBeGreaterThan(100);
});
