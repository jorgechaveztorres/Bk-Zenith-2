import { Router } from 'express';
import rideRoutes from './ride.routes';
import walletRoutes from './wallet.routes';
import topupRoutes from './topup.routes';
import pricingRoutes from './pricing.routes';
import authRoutes from './auth.routes';
import geoRoutes from './geo.routes';
import restaurantRoutes from './restaurants.routes';
import adminRoutes from './admin.routes';
import driverDocumentsRoutes from './driver-documents.routes';
import pushRoutes from './push.routes';
import rideEvidenceRoutes from './ride-evidence.routes';
import destinationChangeRoutes from './destination-change.routes';
import disputeRoutes from './dispute.routes';
import driverSafetyRoutes from './driver-safety.routes';
import taxiRoutes from './taxi.routes';

const router = Router();

router.use('/auth', authRoutes);
router.use('/rides', rideRoutes);
router.use('/rides', rideEvidenceRoutes);
router.use('/rides', destinationChangeRoutes);
router.use('/rides', disputeRoutes);
router.use('/wallet', walletRoutes);
router.use('/topups', topupRoutes);
router.use('/pricing', pricingRoutes);
router.use('/geo', geoRoutes);
router.use('/restaurants', restaurantRoutes);
router.use('/admin', adminRoutes);
router.use('/driver', driverDocumentsRoutes);
router.use('/driver-safety', driverSafetyRoutes);
router.use('/push', pushRoutes);
router.use('/taxi', taxiRoutes);

export default router;
