# Build AI App API Workshop

In this workshop, you will build an API that generates postcards using AI, and stores it for later reference.

You will learn about:
1. Cloudflare Workers and Hono
2. Workers AI
3. Cloudflare R2

## Prerequisites

- Cloudflare Account
- Access to Cloudflare R2 (for verification, you will need to enter your Credit Card details. You however, can use R2 for free with limitations)

## Steps

### 1. Get started

- Create a new Hono application using the following command:

  ```sh
  npm create cloudflare@latest -- image-generation-api --framework=hono
  ```

- When asked `Do you want to use git for version control?`, select **Yes**
- When asked `Do you want to deploy your application?`, select **No**

We will deploy the API later.

### 2. Start server
You can start the local development server with the following command:

```sh
npm run dev
```

This will start the server on `localhost:8787`. Navigate to `localhost:8787/message`. You will see `Hello Hono!`.

### 3. Handle user input

Create a `/api/image/prompt` POST endpoint to accept user input.

```ts
app.post("/api/image/prompt", async (c) => {
  const { city } = await c.req.json();
  return c.json({ city });
});
```

### 4. Use AI to generate prompt

- Add [Workers AI](https://developers.cloudflare.com/workers-ai/) bindings to your `wrangler.jsonc` file, and generate the types

  ```json
  {
    "ai": {
      "binding": "AI"
    }
  }
  ```

  ```sh
  npm run cf-typegen
  ```

- Update the `/api/image/prompt` POST endpoint, to use AI to generate the image prompt.

  ```ts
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
  ```

### 5. Generate post cards

- Create a `/api/image/generation` POST endpoint. This endpoint will take the image prompt, city name, and the name of the user.

  ```ts
  app.post("/api/image/generation", async (c) => {
    const { imagePrompt, city, name } = await c.req.json();
    return c.json({ imagePrompt, city, name });
  });
  ```

- Update the endpoint to use an image generation model to generate the image. You will also need to import the `node:buffer` package for file conversion.

  ```ts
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
    return new Response(buffer, {
      status: 200,
    });
  });
  ```

- Add the `nodejs_compat` compatibility flag to `wrangler.jsonc` file.

  ```json
  {
    "compatibility_flags": ["nodejs_compat"],
  }
  ```

### 6. Save the Post Cards

- Create an R2 bucket

  ```sh
  npx wrangler r2 bucket create postcard-api
  ```

- Let the CLI add the bindings for you!
  ```txt
  Creating bucket 'postcard-api'...
  ✅ Created bucket 'postcard-api' with default storage class of Standard.
  To access your new R2 Bucket in your Worker, add the following snippet to your configuration file:
  {
    "r2_buckets": [
      {
        "bucket_name": "postcard-api",
        "binding": "postcard_api"
      }
    ]
  }
  ✔ Would you like Wrangler to add it on your behalf? … yes
  ✔ What binding name would you like to use? … BUCKET
  ✔ For local dev, do you want to connect to the remote resource instead of a local resource? … no
  ```

- Create the types.
  ```sh
  npm run cf-typegen
  ```

- Update the `/api/image/generation` endpoint to save this image in the bucket.

  ```ts
  ...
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
  ```

### 7. Retrieve postcard

- Create a `/api/images/:key` GET endpoint to fetch an image.

```ts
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
```

### 8. Deploy the application

To deploy the application, run the command:
```sh
npm run deploy
```