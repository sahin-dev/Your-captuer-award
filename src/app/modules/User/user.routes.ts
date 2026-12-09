import { Router } from "express";
import { userController } from "./user.controller";
import { fileUploader } from "../../../helpers/fileUploader";
import auth from "../../middlewares/auth.middleware";
import validateRequest from "../../middlewares/validation.middleware";
import { userSchema } from "./user.validation";
import { UserRole } from "../../../prismaClient";
import { userStoreController } from "./UserStore/userStore.controller";





const router = Router()



router.get("/", auth(UserRole.ADMIN), userController.getUsers)
// Kept above "/:userId" so "export" is not read as a user id.
router.get("/export", auth(UserRole.ADMIN), userController.exportUsers)
router.put("/",auth(),validateRequest(userSchema.updateUserSchema), fileUploader.filesystemUploadAvatar, userController.updateUserProfile)
router.patch("/avatar",auth(), fileUploader.filesystemUploadAvatar, userController.uploadAvatar)
router.patch("/cover", auth(),fileUploader.filesystemUploadCover, userController.uploadCover )
router.post("/forget-password",validateRequest(userSchema.forgetPasswordSchema), userController.forgetPassword)
router.patch("/reset-password",validateRequest(userSchema.resetPasswordSchema), userController.resetPassword)
router.put("/change-password",auth(), validateRequest(userSchema.changePasswordSchema), userController.changePassword)
router.post("/verify-otp",validateRequest(userSchema.verifyOtpSchema), userController.verifyOtp)

router.get("/store", auth(),userStoreController.getStoreData)
router.get("/progress", auth(), userController.getUserProgress)
router.get("/search", auth(), userController.searchUser)
router.get("/photos/:photoId", auth(), userController.getUserPhotoAchievements)

router.get("/:userId", auth(UserRole.ADMIN), userController.getUserDetails)
router.patch("/:userId",auth(UserRole.ADMIN),validateRequest(userSchema.updateUserAdminSchema), userController.updateUser)
router.delete("/delete-account", auth(), validateRequest(userSchema.deleteAccountSchema),
 userController.deleteAccount)
export const userRoutes = router
