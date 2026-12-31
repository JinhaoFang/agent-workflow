/** 每次采集在独立模块环境加载磁盘上的技能及其依赖，不让常驻监听器的模块缓存固定版本。 */
import { parentPort, workerData } from "node:worker_threads";
import { dashboard } from "./model.ts";

parentPort!.postMessage(await dashboard(workerData));
