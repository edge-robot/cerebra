/**
 * Bob demo replacement for `ros-transport-mode.ts` (ADR D21): every ROS
 * client connects to `ws(s)://<page authority>/bob/ros` only.
 */
import type {RosTransportMode} from "./ros-url";

export const ROS_TRANSPORT_MODE: RosTransportMode = "bob";
