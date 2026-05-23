import { convertFileSrc } from "@tauri-apps/api/core";
import { Cubism4ModelSettings, Live2DModel } from "pixi-live2d-display";
import type * as PIXI from "pixi.js";

function isTauri(): boolean {
  return typeof (window as any).__TAURI__ !== "undefined";
}

export async function createLive2DModel(
  app: PIXI.Application,
  jsonUrl: string,
): Promise<Live2DModel> {
  const tauri = isTauri();
  const resolvedUrl = tauri
    ? convertFileSrc(jsonUrl)
    : new URL(jsonUrl, window.location.href).toString();

  const response = await fetch(resolvedUrl);
  if (!response.ok) {
    throw new Error(
      `Failed to load model JSON (status ${response.status}) from: ${resolvedUrl}`,
    );
  }
  const modelJSON = await response.json();

  const settings = new Cubism4ModelSettings({
    ...modelJSON,
    url: resolvedUrl,
  });

  const baseDir = tauri
    ? jsonUrl.substring(0, jsonUrl.lastIndexOf("/"))
    : resolvedUrl.substring(0, resolvedUrl.lastIndexOf("/") + 1);

  settings.replaceFiles((file: string) => {
    if (tauri) {
      return convertFileSrc(baseDir + "/" + file);
    }
    return new URL(file, resolvedUrl).toString();
  });

  const model = await Live2DModel.from(settings);

  model.anchor.set(0.5, 0.5);

  const internalModel = model.internalModel;
  const modelWidth = internalModel.width;
  const modelHeight = internalModel.height;

  if (modelWidth > 0 && modelHeight > 0) {
    const targetHeight = app.screen.height * 0.7;
    const scale = Math.min(targetHeight / modelHeight, 0.5);
    model.scale.set(scale);
  } else {
    model.scale.set(0.35);
  }

  return model;
}
