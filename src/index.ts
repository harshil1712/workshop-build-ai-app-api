import { Hono } from "hono";
import { Buffer } from "node:buffer";

const app = new Hono<{ Bindings: CloudflareBindings }>();

app.get("/message", (c) => {
  return c.text("Hello Hono!");
});

app.post("/api/image/prompt", async (c) => {
  const { city } = await c.req.json();
  let imagePrompt: string = "";
  const response = await c.env.AI.run("@cf/openai/gpt-oss-20b", {
    input: city,
    instructions:
      "You are an expert prompt engineer. You help the user write prompts that can be used to generate high quality images using AI image generation models.  The style of the image should always be similar to a Postcard. If the user's prompt is not related to image generation, you politely inform them that you can only help with image generation prompts. You only return the detailed prompt. No other text should be returned.",
  });
  // Extracting the AI's message from the response
  if (response && response.output) {
    // Find the AI message in the response
    let aiMessage = response.output.find(
      (item) => item.type === "message" && item.role === "assistant"
    );
    // Extract the text output from the AI message
    if (aiMessage && Array.isArray(aiMessage.content)) {
      imagePrompt =
        aiMessage.content.find((c) => c.type === "output_text")?.text ?? "";
    }
  }
  return c.json({ city, imagePrompt });
});

app.post("/api/image/generation", async (c) => {
  const { imagePrompt, city, name } = await c.req.json();

  // Call the Leonardo model to generate an image based on the prompt
  const generateImage = await c.env.AI.run("@cf/leonardo/lucid-origin", {
    prompt: imagePrompt,
    num_steps: 3,
  });

  if (!generateImage || !generateImage.image) {
    return c.json({ message: `Failed to generate image` }, 500);
  }

  // The image is returned as a base64-encoded string
  const base64Image = generateImage.image;

  // Use the image property from the response
  const buffer = Buffer.from(base64Image, "base64");

  // Create key for the image file
  const key = `postcards-${city}-${name}-${Date.now()}.png`;

  // Upload the image to R2
  await c.env.BUCKET.put(key, buffer, {
    httpMetadata: {
      contentType: "image/png",
    },
  });
  return c.json({ message: "Image generated and uploaded successfully", key });
});

app.get("/api/images/:key", async (c) => {
  const { key } = c.req.param();
  const object = await c.env.BUCKET.get(key);
  if (!object) {
    return c.json({ message: "Image not found" }, 404);
  }
  const arrayBuffer = await object.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  return c.body(buffer, 200, {
    "Content-Type": "image/png",
  });
});

app.get("/api/images", async (c) => {
  // List all objects in the R2 bucket
  const listed = await c.env.BUCKET.list();

  // Extract relevant information from each object
  const images = listed.objects.map((obj) => {
    // Parse the key to extract city and name
    // Format: postcards-{city}-{name}-{timestamp}.png
    const parts = obj.key.split('-');
    const timestamp = parts[parts.length - 1].replace('.png', '');
    const name = parts[parts.length - 2];
    const city = parts.slice(1, parts.length - 2).join('-');

    return {
      key: obj.key,
      city,
      name,
      timestamp: parseInt(timestamp),
      uploaded: obj.uploaded,
      size: obj.size
    };
  });

  // Sort by timestamp (most recent first)
  images.sort((a, b) => b.timestamp - a.timestamp);

  return c.json({ images });
});

app.get("/api/colo", async (c) => {
  // Get the Cloudflare location information from the request
  const cf = c.req.raw.cf;
  const city = cf?.city || "Unknown";
  const country = cf?.country || "Unknown";
  const colo = cf?.colo || "Unknown";

  return c.json({ city, country, colo });
});

export default app;
