'use client';
import { PageHeaderHeading } from './page-header-filters';
export const PageFrame = ({ children, heading }: { children: React.ReactNode; heading?: React.ReactNode }) => <><PageHeaderHeading>{heading}</PageHeaderHeading>{children}</>;
