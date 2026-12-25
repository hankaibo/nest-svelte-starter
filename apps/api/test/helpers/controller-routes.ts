import { RequestMethod, type Type } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import type { DiscoveryService, MetadataScanner } from '@nestjs/core';

// @Public() and @Can.Anyone() are checked through the same metadata keys used by
// @nestjs/authentication and @nestjs/authorization, so tests stay aligned with both guards.
export const AUTHENTICATION_PUBLIC = Symbol.for('@nestjs/authentication:public');
export const CAN_ANYONE_METADATA = 'authorization:can-anyone';
const BODY_PARAM_TYPE = 3; // Nest @nestjs/common RouteParamtypes.BODY

export interface ScannedRoute {
  controller: string;
  method: string;
  path: string;
  guards: string[];
  open: boolean;
  hasBody: boolean;
}

const normalizePath = (value: string | string[] | undefined): string[] => {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).flatMap((part) => part.split('/')).filter(Boolean);
};

const joinPath = (...parts: Array<string | string[] | undefined>): string =>
  `/${parts.flatMap((part) => normalizePath(part)).join('/')}`;

const guardNames = (target: object): string[] => {
  const guards = Reflect.getMetadata(GUARDS_METADATA, target) as unknown[] | undefined;
  if (!guards) return [];
  return guards.map((guard) => {
    if (typeof guard === 'function') return guard.name;
    if (guard && typeof guard === 'object') return guard.constructor.name;
    return String(guard);
  });
};

const isOpenRoute = (controller: Type<unknown>, handler: Function): boolean => {
  // Mirrors @nestjs/authorization routeChecks(): method-level @Public/@Authenticate
  // wins over the class-level decorator, and either decorator opens the route.
  const methodPublic = Reflect.getMetadata(AUTHENTICATION_PUBLIC, handler) as boolean | undefined;
  const methodOpen = methodPublic === true || Reflect.getMetadata(CAN_ANYONE_METADATA, handler) === true;
  const classOpen =
    Reflect.getMetadata(CAN_ANYONE_METADATA, controller) === true ||
    (methodPublic === undefined && Reflect.getMetadata(AUTHENTICATION_PUBLIC, controller) === true);
  return methodOpen || classOpen;
};

const hasBodyParam = (controller: Type<unknown>, methodName: string): boolean => {
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, methodName) as
    | Record<string, unknown>
    | undefined;
  return args !== undefined && Object.keys(args).some((key) => key.startsWith(`${BODY_PARAM_TYPE}:`));
};

export const scanControllerRoutes = (
  controllers: ReturnType<DiscoveryService['getControllers']>,
  scanner: MetadataScanner,
): ScannedRoute[] => {
  const routes: ScannedRoute[] = [];

  for (const wrapper of controllers) {
    const controller = wrapper.metatype as Type<unknown> | undefined;
    const instance = wrapper.instance as object | undefined;
    if (!controller || !instance) continue;

    const prototype = Object.getPrototypeOf(instance) as object;
    const controllerPath = Reflect.getMetadata(PATH_METADATA, controller) as string | string[] | undefined;

    for (const methodName of scanner.getAllMethodNames(prototype)) {
      const handler = (prototype as Record<string, unknown>)[methodName];
      if (typeof handler !== 'function') continue;

      const methodPath = Reflect.getMetadata(PATH_METADATA, handler) as string | string[] | undefined;
      const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (methodPath === undefined || requestMethod === undefined) continue;

      routes.push({
        controller: controller.name,
        method: RequestMethod[requestMethod] ?? String(requestMethod),
        path: joinPath(controllerPath, methodPath),
        guards: [...new Set([...guardNames(controller), ...guardNames(handler)])],
        open: isOpenRoute(controller, handler),
        hasBody: hasBodyParam(controller, methodName),
      });
    }
  }

  return routes;
};