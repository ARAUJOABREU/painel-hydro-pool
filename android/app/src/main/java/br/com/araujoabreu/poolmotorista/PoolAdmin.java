package br.com.araujoabreu.poolmotorista;

import android.app.admin.DeviceAdminReceiver;

/**
 * Administrador do aparelho. Só tem efeito no celular da empresa configurado como "dono do aparelho":
 *   adb shell dpm set-device-owner br.com.araujoabreu.poolmotorista/.PoolAdmin
 * Com isso o app atualiza sozinho e libera as próprias permissões de localização, sem root.
 */
public class PoolAdmin extends DeviceAdminReceiver { }
