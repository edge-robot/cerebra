/**
 * Build-time ROS transport mode (ADR D21). Ordinary builds use this file.
 * The `bob-demo` configuration swaps it for `ros-transport-mode.bob-demo.ts`
 * through angular.json `fileReplacements`; there is no runtime switch.
 */
import type {RosTransportMode} from "./ros-url";

export const ROS_TRANSPORT_MODE: RosTransportMode = "default";
