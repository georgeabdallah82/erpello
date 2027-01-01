'use client'
import { createContext, useContext } from 'react'
import type { FeatureId } from '@/lib/features'

// The parts this company hasn't got, for the buttons and sections of pages that stay open without them. The server refuses them by itself.
export const FeaturesOff = createContext<readonly FeatureId[]>([])
export const useFeature = (id: FeatureId) => !useContext(FeaturesOff).includes(id)
